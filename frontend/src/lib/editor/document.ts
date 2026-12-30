import { tick } from 'svelte';
import * as api from '$lib/api-offline';
import { DocSync } from '$lib/sync';
import { PdfDoc, type PageView } from '$lib/pdf/pdf';
import { buildPageView } from '$lib/pdf/pageView.svelte';
import { RENDER_SCALE, type EditorStore } from './store.svelte';

/** Load document meta + PDF and build the initial page views. */
export async function loadDocument(store: EditorStore): Promise<void> {
  // a hung fetch would leave the loader spinning forever — fail after 15s
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error('document load timed out')), 15000)
  );
  store.doc = await Promise.race([api.getDocument(store.docId), timeout]);
  // Load PDF as a blob so it can be cached in IndexedDB for offline use
  const blob = await Promise.race([api.getPdfBlob(store.docId), timeout]);
  const buffer = await blob.arrayBuffer();
  store.pdf = await Promise.race([PdfDoc.loadFromBuffer(buffer), timeout]);
  await rerender(store);
}

/** (Re)build all page views at the fixed render scale and paint the canvases.
 *  Zoom changes never call this — pages keep their base resolution and the
 *  zoom is a pure CSS transform (see +page.svelte). */
export async function rerender(store: EditorStore): Promise<void> {
  const pdf = store.pdf;
  if (!pdf) return;
  const z = RENDER_SCALE;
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

/** Render into an offscreen canvas, then swap it into the visible canvas
 *  synchronously (width-set clears, drawImage repaints — same JS task, so the
 *  browser never paints the blank intermediate). This kills the flicker when
 *  zoom-triggered re-renders replace a visible page. */
async function paintOffscreen(
  store: EditorStore,
  pv: PageView,
  canvas: HTMLCanvasElement,
  paint: (c: HTMLCanvasElement) => Promise<void>
): Promise<void> {
  const tmp = document.createElement('canvas');
  await paint(tmp);
  store.int.bitmap.set(pv.num, tmp); // cache for synchronous remount blits
  const ctx = canvas.getContext('2d');
  canvas.style.width = tmp.style.width;
  canvas.style.height = tmp.style.height;
  canvas.width = tmp.width;
  canvas.height = tmp.height;
  ctx?.drawImage(tmp, 0, 0);
}

/** Paint a page canvas, serialized per page: pdf.js throws if two renders hit
 *  the same canvas concurrently (zoom rerender + window remount). Skips stale
 *  views (superseded zoom) and repaints if the canvas element was rebound. */
export async function renderOnce(
  store: EditorStore,
  pv: PageView,
  canvas: HTMLCanvasElement
): Promise<void> {
  if (store.int.rendering.has(pv.num)) return;
  store.int.rendering.add(pv.num);
  try {
    if (store.pages[pv.num - 1] !== pv) return; // stale view (newer zoom won)
    await paintOffscreen(store, pv, canvas, (c) => pv.render(c));
    store.int.painted.set(pv.num, pv);
    if (store.int.canvases[pv.num] !== canvas) {
      const c = store.int.canvases[pv.num];
      if (c) await paintOffscreen(store, pv, c, (tc) => pv.render(tc)); // canvas was rebound (remount) mid-render
    }
  } finally {
    store.int.rendering.delete(pv.num);
  }
}

/** Re-render a mounted page canvas at a higher backing resolution (zoomed in).
 *  Layout size is unchanged — only canvas.width/height grow — so no scroll or
 *  layout math is affected. Serialized per page like renderOnce. */
export async function renderBoostedOnce(
  store: EditorStore,
  pv: PageView,
  canvas: HTMLCanvasElement,
  boost: number
): Promise<void> {
  if (store.int.rendering.has(pv.num)) return;
  store.int.rendering.add(pv.num);
  try {
    if (store.pages[pv.num - 1] !== pv) return;
    await paintOffscreen(store, pv, canvas, (c) => pv.renderBoosted(c, boost));
    store.int.painted.set(pv.num, pv);
  } finally {
    store.int.rendering.delete(pv.num);
  }
}

/** After the zoom rests, give visible pages a sharper backing resolution when
 *  zoomed in past the base render scale (pure canvas resolution — layout and
 *  scroll are untouched). Zooming back out restores the base render.
 *  Pages are re-rendered SEQUENTIALLY with small gaps: firing every visible
 *  page's pdf.js rasterization at once blocked the main thread for seconds
 *  on iPad (full UI freeze ~250ms after every zoom gesture). */
export function boostVisiblePages(store: EditorStore): void {
  const s = store.cssScale;
  const boost = s > 1.25 ? Math.min(3, s) : 1;
  const queue: { pv: PageView; c: HTMLCanvasElement; target: number }[] = [];
  for (const pv of store.visiblePages) {
    const c = store.int.canvases[pv.num];
    if (!c) continue;
    const prev = store.int.boosted.get(pv.num) ?? 1;
    if (boost > prev + 0.05) queue.push({ pv, c, target: boost });
    else if (boost < prev - 0.05) queue.push({ pv, c, target: 1 });
  }
  let i = 0;
  const step = (): void => {
    if (i >= queue.length) return;
    const { pv, c, target } = queue[i++];
    const done = target > 1 ? renderBoostedOnce(store, pv, c, target) : renderOnce(store, pv, c);
    void done
      .then(() => store.int.boosted.set(pv.num, target))
      .catch(() => {})
      .finally(() => setTimeout(step, 60)); // breathe between pages
  };
  step();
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
