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

  get pageCount(): number {
    return this.proxy.numPages;
  }

  page(n: number): Promise<any> {
    return this.proxy.getPage(n);
  }
}

/** Build a renderable view of one page at the given scale. Text items are NOT
 *  extracted here (getTextContent is expensive on huge PDFs) — call ensureText(). */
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
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
  };
  return view;
}
