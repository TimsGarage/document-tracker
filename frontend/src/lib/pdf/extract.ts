import { PdfDoc } from './pdf';
import { uploadThumb, apiBase, type PageText } from '$lib/api';

/** cap pages we extract/OCR at upload time (huge PDFs stay fast) */
export const MAX_EXTRACT_PAGES = 500;

/**
 * Extract plain text for every page of a PDF file (client-side, pdf.js).
 * Pages with (near-)empty text are flagged `scanned` (OCR candidates).
 */
export async function extractTextPages(file: File): Promise<PageText[]> {
  const buf = await file.arrayBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: 'application/pdf' }));
  let pdf;
  try {
    pdf = await PdfDoc.load(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const n = Math.min(pdf.pageCount, MAX_EXTRACT_PAGES);
  const out: PageText[] = [];
  const workers = Math.min(4, n);
  let next = 1;
  const pageText = async (p: number): Promise<PageText> => {
    const page = await pdf.page(p);
    const tc = await page.getTextContent();
    const text = (tc.items as { str?: string }[])
      .map((it) => it.str ?? '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { page: p, text, scanned: text.length < 10 };
  };
  const run = async (): Promise<void> => {
    while (next <= n) {
      const i = next++;
      out.push(await pageText(i));
    }
  };
  await Promise.all(Array.from({ length: workers }, () => run()));
  out.sort((a, b) => a.page - b.page);
  return out;
}

/** Render page 1 of an already-stored document to a PNG blob and upload it. */
export async function ensureThumbnail(docId: number): Promise<boolean> {
  try {
    // MUST go through apiBase(): a relative /api/files/... URL hits the
    // frontend host in split-host deployments (api on a separate domain),
    // which has no such route — that produced a harmless but noisy 404 in
    // the logs for every document without a thumbnail.
    const res = await fetch(`${apiBase()}/api/files/${docId}`, { credentials: 'include' });
    if (!res.ok) return false;
    const blob = await renderThumbnailBlob(await res.blob());
    await uploadThumb(docId, blob);
    return true;
  } catch {
    return false;
  }
}

/** Render page 1 of a PDF blob to a PNG blob (thumbnail). */
export async function renderThumbnailBlob(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const pdf = await PdfDoc.load(url);
    const page = await pdf.page(1);
    const scale = 240 / page.getViewport({ scale: 1 }).width;
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = vp.width;
    canvas.height = vp.height;
    const ctx = canvas.getContext('2d')!;
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png')
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Render page 1 of a PDF file to a PNG blob (thumbnail). */
export async function renderThumbnail(file: File): Promise<Blob> {
  return renderThumbnailBlob(new Blob([await file.arrayBuffer()], { type: 'application/pdf' }));
}
