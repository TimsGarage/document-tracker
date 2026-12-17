import { tick } from 'svelte';
import * as api from '$lib/api';
import { DocSync } from '$lib/sync';
import { PdfDoc, buildPageView, type PageView } from '$lib/pdf/pdf';
import type { EditorStore } from './store.svelte';
import { measurePageGap } from './view';

/** Load document meta + PDF and build the initial page views. */
export async function loadDocument(store: EditorStore): Promise<void> {
  // a hung fetch would leave the loader spinning forever — fail after 15s
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('document load timed out')), 15000)
  );
  store.doc = await Promise.race([api.getDocument(store.docId), timeout]);
  store.pdf = await Promise.race([PdfDoc.load(api.fileUrl(store.docId)), timeout]);
  await rerender(store);
}

/** (Re)build all page views at the current zoom and paint the canvases. */
export async function rerender(store: EditorStore): Promise<void> {
  const pdf = store.pdf;
  if (!pdf) return;
  const z = store.zoom;
  // nothing to do when the baked zoom already matches (e.g. the mount-time
  // zoom timer firing right after loadDocument rendered at this zoom)
  if (store.pages.length > 0 && store.renderedZoom === z) return;
  const seq = ++store.int.renderSeq;
  // fetch page objects with bounded concurrency — sequential getPage() calls
  // made opening a 1000-page PDF take seconds
  const n = pdf.pageCount;
  const views: PageView[] = new Array(n);
  let next = 1;
  const worker = async (): Promise<void> => {
    // `next++` is safe here: JS is single-threaded, so check-and-increment is atomic
    while (next <= n) {
      const i = next++;
      views[i - 1] = await buildPageView(await pdf.page(i), z);
    }
  };
  await Promise.all(Array.from({ length: Math.min(12, n) }, () => worker()));
  if (seq !== store.int.renderSeq) return; // superseded by a newer zoom change
  store.pages = views;
  store.renderedZoom = z;
  await tick();
  measurePageGap(store); // re-measure after every zoom so topOf stays exact
  // paint mounted canvases after the swap; canvases keep their old pixels
  // until painted, so pages never flash blank
  await Promise.all(
    views.map((pv) => {
      const c = store.int.canvases[pv.num];
      // paint if mounted and not already painted with this exact view
      return c && store.int.painted.get(pv.num) !== pv ? renderOnce(store, pv, c) : undefined;
    })
  );
  // No scroll compensation needed: the CSS `zoom` preview already laid out the
  // content at exactly this zoom (pages/gap/padding are proportional to
  // renderedZoom), so scroll offsets map 1:1 onto the new layout.
  store.int.pinchAnchor = null;
}

/** Paint a page canvas, serialized per page: pdf.js throws if two renders hit
 *  the same canvas concurrently (zoom rerender + window remount). Skips stale
 *  views (superseded zoom) and repaints if the canvas element was rebound. */
export async function renderOnce(store: EditorStore, pv: PageView, canvas: HTMLCanvasElement): Promise<void> {
  if (store.int.rendering.has(pv.num)) return;
  store.int.rendering.add(pv.num);
  try {
    if (store.pages[pv.num - 1] !== pv) return; // stale view (newer zoom won)
    await pv.render(canvas);
    store.int.painted.set(pv.num, pv);
    if (store.int.canvases[pv.num] !== canvas) {
      const c = store.int.canvases[pv.num];
      if (c) await pv.render(c); // canvas was rebound (remount) mid-render
    }
  } finally {
    store.int.rendering.delete(pv.num);
  }
}

/** Connect the live-sync WebSocket for this document. */
export function connectSync(store: EditorStore): void {
  const sync = new DocSync(store.docId, {
    onOps: (m) => (store.ops = m),
    onPresence: (n) => (store.presence = n),
    onStatus: (s) => (store.status = s)
  });
  sync.connect();
  store.int.sync = sync;
}

export function disconnectSync(store: EditorStore): void {
  store.int.sync?.close();
  store.int.sync = null;
}
