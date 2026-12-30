import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { textItemToPdfRect, type TextItemLike } from './geometry';

// pdf.js (~450 KB) is imported lazily in PdfDoc.load so the library page and
// app shell don't pay for it; only the editor route triggers the download.

export interface PdfTextItem extends TextItemLike {
  str: string;
}

interface ViewportLike {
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
      withCredentials: true
    } as Parameters<typeof pdfjs.getDocument>[0]);
    return new PdfDoc(await task.promise);
  }

  /** Load from an ArrayBuffer (used when PDF is cached in IndexedDB for offline). */
  static async loadFromBuffer(data: ArrayBuffer): Promise<PdfDoc> {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const task = pdfjs.getDocument({ data } as unknown as Parameters<typeof pdfjs.getDocument>[0]);
    return new PdfDoc(await task.promise);
  }

  get pageCount(): number {
    return this.proxy.numPages;
  }

  page(n: number): Promise<any> {
    return this.proxy.getPage(n);
  }
}

/** Build a renderable view of one page at the given scale. Text items are NOT
 *  extracted here (getTextContent is expensive on huge PDFs) — call ensureText(). */

/** Text extractions run through this chain so only ONE page's getTextContent
 *  runs at a time. Mounting a window of pages used to fire every extraction
 *  simultaneously, and the main-thread bursts froze the UI for seconds while
 *  scrolling through a text-heavy PDF (iPad). */
let textChain: Promise<void> = Promise.resolve();

export function scheduleTextExtraction(view: PageView): void {
  textChain = textChain.then(() => view.ensureText()).catch(() => {});
}

export async function buildPageView(page: any, scale: number): Promise<PageView> {
  const viewport = page.getViewport({ scale }) as ViewportLike;
  let textLoaded = false;
  const view: PageView = {
    num: page.pageNumber,
    width: viewport.width,
    height: viewport.height,
    viewport,
    textItems: [],
    ensureText: async () => {
      if (view.textItems.length || textLoaded) return;
      textLoaded = true;
      // cache on the underlying pdf.js page object: survives zoom rebuilds,
      // so text is extracted at most once per page per document load
      const cached = (page as any).__docTextItems as PdfTextItem[] | undefined;
      if (cached) {
        view.textItems = cached;
        return;
      }
      const text = await page.getTextContent();
      const items: PdfTextItem[] = (text.items as any[])
        .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
        .map((it) => ({ str: it.str, rect: textItemToPdfRect(it) }));
      (page as any).__docTextItems = items;
      view.textItems = items;
    },
    render: async (canvas: HTMLCanvasElement) => {
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      await page.render({ canvasContext: ctx, viewport }).promise;
    },
    renderBoosted: async (canvas: HTMLCanvasElement, boost: number) => {
      const b = Math.max(1, Math.min(4, boost));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      canvas.width = Math.round(viewport.width * b);
      canvas.height = Math.round(viewport.height * b);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      const hiViewport = page.getViewport({ scale: (viewport.scale || 1) * b }) as ViewportLike;
      await page.render({ canvasContext: ctx, viewport: hiViewport }).promise;
    }
  };
  return view;
}
