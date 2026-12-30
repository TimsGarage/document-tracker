import type { OpMap, SyncStatus } from '$lib/sync';
import type { PageView, PdfDoc } from '$lib/pdf/pdf';
import type { PdfPoint } from '$lib/pdf/geometry';
import type { DocumentDto } from '$lib/types';
import type { HistoryEntry } from '$lib/history';
import type { DocSync } from '$lib/sync';

export type Tool = 'select' | 'pen' | 'highlight' | 'text' | 'eraser';

/** Tools that capture the whole touch gesture (finger pans, pen draws/erases). */
export const isDrawTool = (t: Tool): boolean => t === 'pen' || t === 'highlight' || t === 'eraser';
export type TbMode = 'top' | 'left' | 'bottom' | 'custom';

export type Drawing =
  | {
      kind: 'pen';
      page: number;
      points: [number, number][];
      widths: number[];
      smooth: import('./smoothing').SmoothState;
    }
  | {
      kind: 'highlight';
      page: number;
      anchor: PdfPoint;
      caret: PdfPoint;
      click: 'single' | 'double' | 'triple';
    };

export interface TextDraft {
  page: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  value: string;
}

export interface PointerTrack {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startAt: number;
  type: string;
  /** page the pointer went down on — with capture on the container, move/up
   *  events retarget to the container, so the page can't be re-derived */
  pvNum: number | null;
}

/** Non-UI internals of the editor store (not reactive). */
export interface EditorInternal {
  canvases: Record<number, HTMLCanvasElement>;
  pageEls: Record<number, HTMLElement>;
  sync: DocSync | null;
  renderSeq: number;
  activePointers: Map<number, PointerTrack>;
  panLast: { x: number; y: number } | null;
  gestureStartDist: number;
  gestureStartZoom: number;
  zoomAnchored: boolean;
  pinchAnchor: { x: number; y: number } | null;
  fingerPanId: number | null;
  clickCount: number;
  lastClickAt: number;
  lastClickPos: PdfPoint | null;
  lastStrokeSent: number;
  zoomTimer: ReturnType<typeof setTimeout> | undefined;
  boostTimer: ReturnType<typeof setTimeout> | undefined;
  /** last backing-resolution boost applied per page (1 = base render) */
  boosted: Map<number, number>;
  viewSaveTimer: ReturnType<typeof setTimeout> | undefined;
  /** pages currently being painted (serializes pdf.js renders per canvas) */
  rendering: Set<number>;
  /** last successfully painted view per page, to detect blank canvases */
  painted: Map<number, unknown>;
  /** last painted bitmap per page — blitted synchronously on remount so a
   *  window shift during zoom never shows a blank page */
  bitmap: Map<number, HTMLCanvasElement>;
  /** timestamp until which the render window is widened (programmatic jump) */
  scrollingUntil: number;
  /** timestamp until which the render window is frozen wide (active pinch) —
   *  window shifts mid-gesture cause page remounts = visible flicker */
  zoomingUntil: number;
  scrollRaf: boolean;
  /** last observed scroll offset — survives the scrollEl binding being nulled
   *  during teardown, so the unload save still has the real position */
  lastScroll: { top: number; left: number };
  /** true once the saved view has been applied on open — until then no position
   *  save may fire, or the mount-time idle save would clobber the stored
   *  position with 0 before the restore lands */
  viewRestored: boolean;
  /** true while applyViewState is actively trying to restore the scroll
   *  offset — onScroll must not treat restore-induced scroll events as user
   *  interaction that enables saves */
  restoring: boolean;
  /** eraser is only active while a pointer button is held down */
  erasing: boolean;
  /** pen samples buffered between animation frames — pushing every Pencil
   *  sample (120-240/s) straight into $state made the live preview rebuild
   *  its full SVG path per sample (O(n²) per stroke) and froze the main
   *  thread for seconds on long strokes */
  pendingPts: [number, number][];
  pendingWs: number[];
  flushRaf: number | undefined;
}

export type { OpMap, PageView, PdfDoc, DocumentDto, HistoryEntry, PdfPoint, SyncStatus };
