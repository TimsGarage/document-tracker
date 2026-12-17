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
  viewSaveTimer: ReturnType<typeof setTimeout> | undefined;
  /** deepest scrollTop seen this session (for the saved reading position) */
  maxScrollTop: number;
  scrollRaf: boolean;
  /** eraser is only active while a pointer button is held down */
  erasing: boolean;
}

export type { OpMap, PageView, PdfDoc, DocumentDto, HistoryEntry, PdfPoint, SyncStatus };
