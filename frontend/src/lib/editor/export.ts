import { PDFDocument, rgb } from 'pdf-lib';
import * as api from '$lib/api';
import type { AnnotationOp, HighlightData, StrokeData, TextData } from '$lib/types';
import type { EditorStore } from './store.svelte';

/** Download the document's annotations as JSON. */
export function exportAnnotationsJson(store: EditorStore): void {
  const ops = [...store.ops.values()];
  const blob = new Blob([JSON.stringify(ops, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${store.doc?.title ?? 'document'}-annotations.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Import annotations from a JSON file (sends each as an op). */
export async function importAnnotationsJson(store: EditorStore, file: File): Promise<number> {
  const ops = JSON.parse(await file.text()) as AnnotationOp[];
  let n = 0;
  for (const op of ops) {
    if (!op.id || !op.kind || !op.page || op.data == null) continue;
    const { docId: _ignored, updatedAt: _ts, ...rest } = op;
    store.int.sync?.sendOp({ ...rest, updatedAt: new Date().toISOString() });
    n++;
  }
  return n;
}

/**
 * Export a copy of the PDF with all annotations burned in (client-side,
 * pdf-lib). Strokes become line segments, highlights translucent quads,
 * text notes drawn as text.
 */
export async function exportPdfBurnIn(store: EditorStore): Promise<void> {
  const res = await fetch(api.fileUrl(store.docId), { credentials: 'include' });
  const src = await PDFDocument.load(await res.arrayBuffer());
  const pages = src.getPages();
  const byPage = new Map<number, AnnotationOp[]>();
  for (const op of store.ops.values()) {
    const list = byPage.get(op.page) ?? [];
    list.push(op);
    byPage.set(op.page, list);
  }
  for (const [pageNo, ops] of byPage) {
    const page = pages[pageNo - 1];
    if (!page) continue;
    const { width, height } = page.getSize();
    for (const op of ops) {
      if (op.kind === 'stroke') {
        const d = op.data as StrokeData;
        const pts = d.points;
        for (let i = 1; i < pts.length; i++) {
          const [x1, y1] = pts[i - 1];
          const [x2, y2] = pts[i];
          const w = (d.widths ? (d.widths[i - 1] + d.widths[i]) / 2 : d.width) * 0.75; // pdf pt
          page.drawLine({
            start: { x: x1, y: height - y1 },
            end: { x: x2, y: height - y2 },
            thickness: Math.max(0.5, w),
            color: hexRgb(d.color),
            opacity: 0.9
          });
        }
      } else if (op.kind === 'highlight') {
        const d = op.data as HighlightData;
        for (const q of d.quads) {
          const xs = [q[0], q[2], q[4], q[6]];
          const ys = [q[1], q[3], q[5], q[7]];
          const x = Math.min(...xs);
          const w = Math.max(...xs) - x;
          const yTop = Math.max(...ys);
          const h = yTop - Math.min(...ys);
          page.drawRectangle({
            x,
            y: height - yTop,
            width: w,
            height: h,
            color: hexRgb(d.color),
            opacity: 0.45
          });
        }
      } else if (op.kind === 'text') {
        const d = op.data as TextData;
        page.drawText(d.text, {
          x: d.x,
          y: height - d.y - d.size,
          size: d.size,
          color: hexRgb(d.color)
        });
      }
    }
  }
  const out = await src.save();
  const blob = new Blob([out as unknown as BlobPart], { type: 'application/pdf' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${store.doc?.title ?? 'document'}.annotated.pdf`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function hexRgb(hex: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return rgb(0, 0, 0);
  const v = parseInt(m[1], 16);
  return rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}

/** OCR pages with no text layer (scans) via tesseract.js, then save to server. */
export async function ocrScannedPages(
  store: EditorStore,
  onProgress?: (done: number, total: number) => void
): Promise<number> {
  const { createWorker } = await import('tesseract.js');
  const pdf = store.pdf;
  if (!pdf) return 0;
  const n = Math.min(pdf.pageCount, 100);
  // find pages with (near-)empty text
  const scanned: number[] = [];
  for (let i = 1; i <= n; i++) {
    const page = await pdf.page(i);
    const tc = await page.getTextContent();
    const text = (tc.items as { str?: string }[])
      .map((x) => x.str ?? '')
      .join('')
      .trim();
    if (text.length < 10) scanned.push(i);
  }
  if (!scanned.length) return 0;
  const worker = await createWorker('eng');
  const results: api.PageText[] = [];
  let done = 0;
  for (const p of scanned) {
    const page = await pdf.page(p);
    const vp = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
    const { data } = await worker.recognize(canvas);
    results.push({ page: p, text: data.text.trim(), scanned: false });
    done++;
    onProgress?.(done, scanned.length);
  }
  await worker.terminate();
  await api.saveDocText(store.docId, results);
  return results.length;
}
