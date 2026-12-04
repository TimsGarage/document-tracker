import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { textItemToPdfRect, type TextItemLike } from './geometry';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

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
  render(canvas: HTMLCanvasElement): Promise<void>;
}

export class PdfDoc {
  private constructor(private proxy: any) {}

  static async load(url: string): Promise<PdfDoc> {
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

/** Build a renderable view of one page at the given scale, incl. text items in PDF coords. */
export async function buildPageView(page: any, scale: number): Promise<PageView> {
  const viewport = page.getViewport({ scale }) as ViewportLike;
  const text = await page.getTextContent();
  const textItems: PdfTextItem[] = (text.items as any[])
    .filter((it) => typeof it.str === 'string' && it.str.trim() !== '')
    .map((it) => ({ str: it.str, rect: textItemToPdfRect(it) }));
  return {
    num: page.pageNumber,
    width: viewport.width,
    height: viewport.height,
    viewport,
    textItems,
    render: async (canvas: HTMLCanvasElement) => {
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      await page.render({ canvasContext: ctx, viewport }).promise;
    }
  };
}
