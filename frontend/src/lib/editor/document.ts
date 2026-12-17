import { tick } from 'svelte';
import * as api from '$lib/api';
import { DocSync } from '$lib/sync';
import { PdfDoc, buildPageView } from '$lib/pdf/pdf';
import type { EditorStore } from './store.svelte';

/** Load document meta + PDF and build the initial page views. */
export async function loadDocument(store: EditorStore): Promise<void> {
  store.doc = await api.getDocument(store.docId);
  store.pdf = await PdfDoc.load(api.fileUrl(store.docId));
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
  const views = [];
  for (let i = 1; i <= pdf.pageCount; i++) {
    views.push(await buildPageView(await pdf.page(i), z));
  }
  if (seq !== store.int.renderSeq) return; // superseded by a newer zoom change
  store.pages = views;
  store.renderedZoom = z;
  // No scroll compensation needed: the CSS `zoom` preview already laid out the
  // content at exactly this zoom (pages/gap/padding are proportional to
  // renderedZoom), so scroll offsets map 1:1 onto the new layout.
  store.int.pinchAnchor = null;
  await tick();
  for (const pv of store.pages) {
    const c = store.int.canvases[pv.num];
    if (c) await pv.render(c);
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
