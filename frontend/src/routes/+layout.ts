// SPA mode: render everything client-side so the app works offline.
// The service worker caches the shell; the Node server is only needed for
// the initial HTML on first load (or when the SW hasn't cached yet).
export const ssr = false;
