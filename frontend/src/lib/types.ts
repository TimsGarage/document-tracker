export interface Folder {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface Tag {
  id: number;
  name: string;
  color: string;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentDto {
  id: number;
  title: string;
  fileName: string;
  size: number;
  folderId: number | null;
  tags: Tag[];
  createdAt: string;
  updatedAt: string;
}

export type AnnotationKind = 'stroke' | 'highlight' | 'text';

/**
 * A single collaborative annotation op. Coordinates inside `data` are PDF
 * user-space points (origin bottom-left, y grows upward, 1 unit = 1/72 inch)
 * so annotations are resolution/zoom independent.
 */
export interface AnnotationOp {
  id: string;
  docId: number;
  kind: AnnotationKind;
  page: number; // 1-based
  data: unknown;
  clientId?: string;
  updatedAt: string; // server-stamped ISO timestamp, used for LWW
  createdAt?: string;
}

export interface StrokeData {
  points: [number, number][];
  color: string;
  width: number; // base width in PDF points
  widths?: number[]; // optional per-point widths (pressure/velocity/taper); fallback = width
}

export interface HighlightData {
  // each quad: [ulx, uly, urx, ury, lrx, lry, llx, lly] in PDF coords
  quads: number[][];
  color: string;
}

export interface TextData {
  x: number; // PDF coords of the baseline start (snapped to text)
  y: number;
  text: string;
  color: string;
  size: number; // in PDF points
}
