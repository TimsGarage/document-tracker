import { textItemToPdfRect } from './geometry';
import type { PageView, PdfTextItem, ViewportLike } from './pdf';

/**
 * Build a renderable view of one page at the given scale. Text items are NOT
 * extracted here (getTextContent is expensive on huge PDFs) — call ensureText().
 *
 * The view is wrapped in $state on purpose: store.pages is a $state field, so
 * consumers read these objects through Svelte's deep proxy. If ensureText
 * mutated a raw (unproxied) object, those writes would bypass the proxy's set
 * trap and readers would keep seeing the stale empty textItems — which is
 * exactly what silently broke the text layer. With the view itself $state,
 * the closure below captures the proxy and every write is reactive.
 * (pdf.js class instances like the viewport are not plain objects, so Svelte
 * leaves them unproxied.)
 */
export async function buildPageView(page: any, scale: number): Promise<PageView> {
  const viewport = page.getViewport({ scale }) as ViewportLike;
  let textLoaded = false;
  const view = $state<PageView>({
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
  });
  return view;
}
