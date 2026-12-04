import type { Handle } from '@sveltejs/kit';

// Serves /config.js dynamically so the backend URL can be configured at
// container runtime (env API_URL) instead of at frontend build time.
// app.html loads it before any module script runs. The frontend no longer
// needs Tapu details: the backend runs the OAuth flow and sets an HttpOnly
// session cookie.
export const handle: Handle = async ({ event, resolve }) => {
  if (event.url.pathname === '/config.js') {
    const apiUrl = process.env.API_URL || process.env.PUBLIC_API_URL || 'http://localhost:8080';
    return new Response(`window.__API_URL__ = ${JSON.stringify(apiUrl)};\n`, {
      headers: { 'content-type': 'application/javascript', 'cache-control': 'no-store' }
    });
  }
  return resolve(event);
};
