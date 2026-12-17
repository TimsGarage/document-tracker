import type { OpMap } from "$lib/sync";
import type { PageView, PdfDoc } from "$lib/pdf/pdf";
import type { AnnotationOp, DocumentDto } from "$lib/types";
import type { HistoryEntry } from "$lib/history";
import type { SyncStatus } from "$lib/sync";
import type { Drawing, EditorInternal, TbMode, TextDraft, Tool } from "./types";

/**
 * Central editor state. Reactive fields use $state; internals live in `int`
 * (plain, non-reactive). Action modules (document/ops/view/pointer) operate
 * on this store.
 */
export class EditorStore {
	// document / rendering
	doc = $state<DocumentDto | null>(null);
	pdf = $state<PdfDoc | null>(null);
	pages = $state<PageView[]>([]);
	zoom = $state(1.4);
	renderedZoom = $state(1.4); // zoom baked into the page views
	cssScale = $derived(
		this.renderedZoom > 0 ? this.zoom / this.renderedZoom : 1,
	);
	error = $state("");
	scrollEl = $state<HTMLElement | undefined>(undefined);

	// tools
	tool = $state<Tool>("pen");
	hlColor = $state("#946ff7cc");
	textColor = $state("#111827");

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
	status = $state<SyncStatus>("connecting");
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
		const wide = Date.now() < this.int.scrollingUntil ? 8 : 4;
		const cur = this.currentPage;
		return this.pages.filter((pv) => Math.abs(pv.num - cur) <= wide);
	});

	/** top offset of page n (1-based) in scroll content, incl. measured gap */
	topOf(n: number): number {
		// the measured gap is in rendered px at pageGapZoom; rescale on zoom change
		const gap = this.int.pageGapZoom > 0 ? (this.int.pageGap * this.renderedZoom) / this.int.pageGapZoom : 0;
		return (this.pageTops[n - 1] ?? 0) + gap * (n - 1);
	}

	/** spacer heights above/below the mounted window so total scroll height
	 *  stays correct with only visiblePages in the DOM */
	visibleWindow = $derived.by(() => {
		const vis = this.visiblePages;
		if (!vis.length || !this.pages.length) return { topPad: 0, bottomPad: 0 };
		const n = this.pages.length;
		const first = vis[0].num;
		const last = vis[vis.length - 1].num;
		const total = this.topOf(n) + this.pages[n - 1].height;
		return { topPad: this.topOf(first), bottomPad: total - (this.topOf(last) + vis[vis.length - 1].height) };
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
	tbMode = $state<TbMode>("top");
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
		viewSaveTimer: undefined,
		rendering: new Set(),
		pageGap: 0,
		pageGapZoom: 0,
		maxScrollTop: 0,
		savedTop: 0,
		resetPending: false,
		painted: new Map(),
		scrollingUntil: 0,
		scrollRaf: false,
		erasing: false
	};

	constructor(readonly docId: number) {}
}
