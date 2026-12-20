import type { OpMap, SyncStatus } from '$lib/sync';
import type { PageView, PdfDoc } from '$lib/pdf/pdf';
import type { PdfPoint } from '$lib/pdf/geometry';
import type { DocumentDto } from '$lib/types';
import type { HistoryEntry } from '$lib/history';
import type { DocSync } from '$lib/sync';

export type Tool = 'select' | 'pen' | 'highlight' | 'text' | 'eraser';

/** Tools that capture the whole touch gesture (finger pans, pen draws/erases). */
export const isDrawTool = (t: Tool): boolean => t === 'pen' || t === 'highlight' || t === 'eraser';
export type TbMode = 'top' | 'left' | 'custom';

export type Drawing =
  | { kind: 'pen'; page: number; points: [number, number][]; widths: number[]; smooth: import('./smoothing').SmoothState }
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
  /** deepest scrollTop seen this session (for the saved reading position) */
  maxScrollTop: number;
  /** position restored on open; used to detect a deliberate scroll back to top */
  savedTop: number;
  /** a reset save is pending (user scrolled back to top) — used by onDestroy */
  resetPending: boolean;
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
  /** eraser is only active while a pointer button is held down */
  erasing: boolean;
}

export type { OpMap, PageView, PdfDoc, DocumentDto, HistoryEntry, PdfPoint, SyncStatus };
