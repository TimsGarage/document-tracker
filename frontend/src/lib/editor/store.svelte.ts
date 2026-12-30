import type { OpMap } from '$lib/sync';
import type { PageView, PdfDoc } from '$lib/pdf/pdf';
import type { AnnotationOp, DocumentDto } from '$lib/types';
import type { HistoryEntry } from '$lib/history';
import type { SyncStatus } from '$lib/sync';
import type { Drawing, EditorInternal, TbMode, TextDraft, Tool } from './types';

/**
 * Central editor state. Reactive fields use $state; internals live in `int`
 * (plain, non-reactive). Action modules (document/ops/view/pointer) operate
 * on this store.
 */
/**
 * Pages are always rendered at this fixed scale; user zoom is a pure CSS
 * transform on top (cssScale = zoom / renderedZoom). Zooming therefore never
 * re-lays-out or re-renders pages — only visible pages get a higher-resolution
 * backing store when zoomed in far (see renderBoosted).
 */
export const RENDER_SCALE = 2;
/** vertical gap / outer padding of the page column, in content px (base scale) */
export const BASE_GAP = 24;

export class EditorStore {
  // document / rendering
  doc = $state<DocumentDto | null>(null);
  pdf = $state<PdfDoc | null>(null);
  pages = $state<PageView[]>([]);
  zoom = $state(1.4);
  renderedZoom = $state(RENDER_SCALE); // fixed render scale of the page views
  cssScale = $derived(this.renderedZoom > 0 ? this.zoom / this.renderedZoom : 1);
  error = $state('');
  scrollEl = $state<HTMLElement | undefined>(undefined);

  // tools
  tool = $state<Tool>('pen');
  hlColor = $state('#946ff7cc');
  textColor = $state('#111827');

  // annotations / sync
  ops = $state<OpMap>(new Map());
  /** ops grouped by page, rebuilt once per ops change (not per page render) */
  opsByPage = $derived.by(() => {
    const m = new Map<number, AnnotationOp[]>();
    for (const op of this.ops.values()) {
      const list = m.get(op.page);
      if (list) list.push(op);
      else m.set(op.page, [op]);
    }
    return m;
  });
  presence = $state(1);
  status = $state<SyncStatus>('connecting');
  selected = $state<string | null>(null);
  history = $state<HistoryEntry[]>([]);

  // in-progress interaction
  drawing = $state<Drawing | null>(null);
  hover = $state<{ page: number; x: number; y: number } | null>(null);
  textDraft = $state<TextDraft | null>(null);
  strokeId: string | null = null;
  multiClickOp: { id: string; x: number; y: number } | null = null;

  // page tracking
  currentPage = $state(1);
  pageInput = $state(1);
  /** bumped on every scroll frame — makes non-reactive scrollTop readable in deriveds */
  scrollTick = $state(0);

  /** cumulative top offset of each page (pages stack flush, no gap) — lets
   *  scroll/page math work without every page being mounted in the DOM */
  pageTops = $derived.by(() => {
    const tops: number[] = [];
    let acc = 0;
    for (const pv of this.pages) {
      tops.push(acc);
      acc += pv.height;
    }
    return tops;
  });

  /** pages near the current one — only these are mounted (huge PDFs).
   *  Window is ±4 (one page of hysteresis so the edge doesn't remount every
   *  page crossing) and ±8 while a programmatic jump is scrolling. */
  visiblePages = $derived.by(() => {
    const now = Date.now();
    const wide = now < this.int.scrollingUntil ? 8 : 4;
    const cur = this.currentPage;
    return this.pages.filter((pv) => Math.abs(pv.num - cur) <= wide);
  });

  /** top offset of page n (1-based) in scroll content — purely analytic:
   *  the CSS gap is exactly BASE_GAP * renderedZoom (see canvasContentStyle),
   *  so this matches the DOM layout to the fraction of a px; measuring from
   *  offsetTop instead rounded per page and drifted on long documents */
  topOf(n: number): number {
    const gap = BASE_GAP * this.renderedZoom;
    return (this.pageTops[n - 1] ?? 0) + gap * (n - 1);
  }

  /** full content size in base (render-scale) px — computed analytically from
   *  page sizes, so the scaled zoom wrapper never needs DOM measurement */
  contentSize = $derived.by(() => {
    const n = this.pages.length;
    if (!n) return { w: 0, h: 0 };
    let w = 0;
    for (const pv of this.pages) if (pv.width > w) w = pv.width;
    const pad = BASE_GAP * this.renderedZoom; // matches canvasContentStyle padding
    return { w, h: this.topOf(n) + this.pages[n - 1].height + 2 * pad };
  });

  /** spacer heights above/below the mounted window so total scroll height
   *  stays correct with only visiblePages in the DOM */
  visibleWindow = $derived.by(() => {
    const vis = this.visiblePages;
    if (!vis.length || !this.pages.length) return { topPad: 0, bottomPad: 0 };
    const n = this.pages.length;
    const first = vis[0].num;
    const last = vis[vis.length - 1].num;
    const total = this.topOf(n) + this.pages[n - 1].height;
    return {
      topPad: this.topOf(first),
      bottomPad: total - (this.topOf(last) + vis[vis.length - 1].height)
    };
  });

  // margin notes: per page, which side strips are open ('left'/'right'/'both')
  noteSides = $state<Record<number, 'left' | 'right' | 'both'>>({});

  toggleNotes(page: number, side: 'left' | 'right'): void {
    const cur = this.noteSides[page];
    let next: 'left' | 'right' | 'both' | undefined;
    if (cur === side) next = undefined;
    else if (!cur) next = side;
    else if (cur !== 'both') next = 'both';
    else next = side === 'left' ? 'right' : 'left';
    if (next) this.noteSides = { ...this.noteSides, [page]: next };
    else {
      const { [page]: _drop, ...rest } = this.noteSides;
      this.noteSides = rest;
    }
  }

  // floating toolbar position
  tbMode = $state<TbMode>('top');
  tbX = $state(0);
  tbY = $state(0);
  tbDragging = $state(false);

  int: EditorInternal = {
    canvases: {},
    pageEls: {},
    sync: null,
    renderSeq: 0,
    activePointers: new Map(),
    panLast: null,
    gestureStartDist: 0,
    gestureStartZoom: 1,
    zoomAnchored: false,
    pinchAnchor: null,
    fingerPanId: null,
    clickCount: 0,
    lastClickAt: 0,
    lastClickPos: null,
    lastStrokeSent: 0,
    zoomTimer: undefined,
    boostTimer: undefined,
    boosted: new Map(),
    viewSaveTimer: undefined,
    rendering: new Set(),
    painted: new Map(),
    bitmap: new Map(),
    scrollingUntil: 0,
    zoomingUntil: 0,
    scrollRaf: false,
    lastScroll: { top: 0, left: 0 },
    viewRestored: false,
    restoring: false,
    erasing: false,
    pendingPts: [],
    pendingWs: [],
    flushRaf: undefined
  };

  constructor(readonly docId: number) {}
}
