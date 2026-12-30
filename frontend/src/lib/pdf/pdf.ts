import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

/**
 * Font/CMap data served from static/pdfjs/ (copied from pdfjs-dist at build
 * time, see scripts/copy-pdfjs-assets.mjs). Without these, getTextContent
 * fails silently in the browser for PDFs using standard fonts — which broke
 * text extraction (highlight snap, search, and the Ctrl+F text layer).
 * Relative to the page origin: these are frontend static assets, correct in
 * split-host deployments too.
 */
const PDFJS_FONT_OPTIONS = {
	standardFontDataUrl: '/pdfjs/standard_fonts/',
	cMapUrl: '/pdfjs/cmaps/',
	cMapPacked: true
};
import type { TextItemLike } from './geometry';

// pdf.js (~450 KB) is imported lazily in PdfDoc.load so the library page and
// app shell don't pay for it; only the editor route triggers the download.

export interface PdfTextItem extends TextItemLike {
  str: string;
}

export interface ViewportLike {
  transform: number[];
  scale: number;
  width: number;
  height: number;
  convertToPdfPoint(x: number, y: number): [number, number];
  convertToViewportPoint(x: number, y: number): [number, number];
}

export interface PageView {
  num: number; // 1-based page number
  width: number; // CSS px at current scale
  height: number;
  viewport: ViewportLike;
  textItems: PdfTextItem[];
  /** load textItems on demand (highlight/text-snap only needs visible pages) */
  ensureText(): Promise<void>;
  render(canvas: HTMLCanvasElement): Promise<void>;
  /** render at `boost`× backing resolution while keeping the CSS layout size —
   *  used when zoomed past the base render scale so pages stay sharp without
   *  changing layout (zoom is a pure CSS transform) */
  renderBoosted(canvas: HTMLCanvasElement, boost: number): Promise<void>;
}

export class PdfDoc {
  private constructor(private proxy: any) {}


  static async load(url: string): Promise<PdfDoc> {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const task = pdfjs.getDocument({
      url,
      // Session is the HttpOnly cookie set by the backend login flow.
      withCredentials: true,
      ...PDFJS_FONT_OPTIONS
    } as Parameters<typeof pdfjs.getDocument>[0]);
    return new PdfDoc(await task.promise);
  }

  /** Load from an ArrayBuffer (used when PDF is cached in IndexedDB for offline). */
  static async loadFromBuffer(data: ArrayBuffer): Promise<PdfDoc> {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const task = pdfjs.getDocument({ data, ...PDFJS_FONT_OPTIONS } as unknown as Parameters<typeof pdfjs.getDocument>[0]);
    return new PdfDoc(await task.promise);
  }

  get pageCount(): number {
    return this.proxy.numPages;
  }

  page(n: number): Promise<any> {
    return this.proxy.getPage(n);
  }
}

/** Text extractions run through this chain so only ONE page's getTextContent
 *  runs at a time. Mounting a window of pages used to fire every extraction
 *  simultaneously, and the main-thread bursts froze the UI for seconds while
 *  scrolling through a text-heavy PDF (iPad). */
let textChain: Promise<void> = Promise.resolve();

export function scheduleTextExtraction(view: PageView): Promise<void> {
  textChain = textChain.then(() => view.ensureText()).catch(() => {});
  return textChain;
}
