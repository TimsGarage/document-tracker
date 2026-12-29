# Documentos

A self-hosted, live-collaborative PDF annotation web app — like tldraw's
multi-device shared canvas, but for PDF documents. Draw with a pen on your
iPad and watch it appear instantly on your laptop.

```
┌────────────┐   WebSocket (ops)   ┌─────────────┐   ┌─────────┐
│  iPad      │◄───────────────────►│  Go backend │◄─►│ sqlite/ │
│  (Svelte 5)│   REST (upload/meta)│  gin + gorm │   │ postgres│
└────────────┘                     └──────┬──────┘   └────┬────┘
┌────────────┐                            │               │
│  Laptop    │◄───────────────────────────┘   PDFs on disk volume
│  (Svelte 5)│      annotations persisted + broadcast per doc room
└────────────┘
```

## Authentication (Tapu IAM)

All access requires a **Tapu** login, using the **confidential
backend-for-frontend flow**: the Go backend is the OAuth client
(`github.com/timsgarage/tapu/sdk/go/oidc`) and the frontend uses
`@timsgarage/svelte-auth/backend` (GitHub Packages). Login is a redirect to
the backend's `GET /auth/login` → Tapu `/oauth/authorize` → backend
`GET /auth/callback`, which exchanges the code (client secret + PKCE) and
sets an **HttpOnly session cookie**. The browser never sees OAuth tokens;
API calls go out with `credentials: 'include'` and mutations carry an
`X-CSRF-Token` served by `GET /auth/me`.

- **Anonymous users get 401** on every endpoint except `GET /api/health` and
  the `/auth/*` flow endpoints.
- The backend verifies Tapu-issued JWTs with
  `github.com/timsgarage/tapu/sdk/go/gin`; requests authenticate via the
  session cookie (lifted to a Bearer header internally) **or** an explicit
  `Authorization: Bearer` token (API clients, tests). Cookie-authenticated
  mutations require a valid CSRF token.
- Every resource is **owned by its creator's Tapu subject (`sub`)**: documents
  (and their PDF files), folders, tags, and annotations/edits all carry
  `owner_id`, and every query is scoped to the caller — users can only see and
  modify their own data.
- The WebSocket authenticates via the session cookie (sent automatically on
  the WS handshake); `?token=` is still accepted for non-browser clients. The
  pdf.js loader fetches the PDF with `withCredentials`.

Configuration (see `.env.example`):

| Env | Purpose |
| --- | --- |
| `TAPU_ISSUER_URL` | Tapu IAM base URL. When empty, the backend runs in **dev mode** (any bearer token, fixed dev user) — refused when `APP_ENV=production`. |
| `TAPU_AUDIENCE` | Expected token audience (`documentos-api`). |
| `TAPU_CLIENT_ID` / `TAPU_CLIENT_SECRET` | **Confidential** OAuth client registered in Tapu (backend only). |
| `TAPU_REDIRECT_URI` | Backend callback URL registered in Tapu, e.g. `http://localhost:8080/auth/callback`. |
| `CSRF_SECRET` | Optional HMAC key for CSRF tokens; random per boot when unset (single instance). |
| `FRONTEND_URL` | Public frontend origin (e.g. `https://documents.timsalokat.dev`). After the OAuth callback on the API host, the browser is redirected back to this origin — without it you'd land on the API host after login. |

### Split-host deployment (api.example.com + app.example.com)

The session cookie is set on the **API host** only. The frontend calls the API
cross-origin with `credentials: 'include'`, so:

- `CORS_ORIGIN` must be the exact frontend origin (e.g.
  `https://documents.timsalokat.dev`) — never `*`, since cookies require
  credentials.
- `API_URL` (frontend) must be the public API URL, e.g.
  `https://api.documents.timsalokat.dev`; the WebSocket URL is derived from it.
- `TAPU_REDIRECT_URI` must be `https://api.documents.timsalokat.dev/auth/callback`
  and registered exactly like that in Tapu.
- Both hosts share the site (`timsalokat.dev`), so `SameSite=Lax` does not
  block the API calls. Have the proxy send `X-Forwarded-Proto: https` so the
  backend marks the cookie `Secure`.

### Reverse proxy

See `deploy/nginx.example.conf` for a complete split-host config. The two
things that break in practice:

- The **api vhost must terminate TLS** (`listen 443 ssl` + a certificate valid
  for `api.documents.timsalokat.dev` — wildcard or SAN). If it doesn't,
  browsers fail with `ERR_SSL_PROTOCOL_ERROR` on the login redirect.
- The proxy must send **`X-Forwarded-Proto: https`** to the backend (session
  cookies are marked `Secure` based on it) and handle the **WebSocket
  upgrade** (`Upgrade`/`Connection` headers) for `/api/ws`.

## Features

- **Library**: upload PDFs (drag & drop), organize into **nested folders** and
  **colored tags**, full-text title search, filter by folder/tag.
- **Editor** (per document, live-synced across all open devices):
  - ✏️ **Pen** — freehand strokes, streamed live while you draw (iPad Apple Pencil friendly)
  - ↩️ **Undo** — Ctrl/Cmd+Z or the toolbar button; undoes your own actions and syncs to all devices
  - 🖍️ **Highlight** — mark text exactly like selecting it in Word:
    **character-level** drag selection (direction doesn't matter),
    **double-click selects a word**, **triple-click selects the line**,
    a plain click selects nothing. Hover shows an indicator over the markable
    character; while dragging you see a live preview of the marked range.
    Quads are computed from pdf.js text items (per-character positions).
  - 🧽 **Eraser** — drag over annotations to delete them (hit-test: stroke
    segment distance, highlight quads, text boxes); undoable, synced live.
  - 🔤 **Text** — click anywhere; the note **snaps to the nearest text baseline**
  - ☝️ **Select** — click an annotation, `Delete`/`Backspace` removes it (synced everywhere)
  - **slim header**: back button, document title, page jump, zoom, presence
  - **floating tool palette**: only the annotation tools (select / pen + color
    + width presets / highlight / text, undo, delete) — glass-style pill,
    draggable anywhere (grip) or docked top-center / left-middle via the dock
    button (persisted in localStorage)
  - **page jump**: "n / total" input in the header, tracks the current page
    while scrolling
  - pen **width presets** (S/M/L/XL) instead of a slider
  - zoom controls (buttons + pinch with instant CSS preview), presence indicator
    ("N online"), reconnecting WebSocket
  - **iPad gestures**: Apple Pencil draws/marks, **finger scrolls** (pointerType
    detection); **two-finger drag pans**, **pinch zooms** (with an 8 px movement
    threshold so scrolling doesn't zoom), **two-finger double-tap = undo**
    (GoodNotes style)
- **Live sync protocol**: each annotation is an op with a client-generated id;
  the server stamps `updatedAt` and broadcasts to the document room. Clients
  resolve conflicts with last-write-wins on `updatedAt` (deterministic tie-break
  by id), so all devices converge. Ops made while the WebSocket is down are
  queued locally, merged into the next snapshot and re-sent on reconnect; if
  WS stays unreachable, a REST poll (2 s) merges server state and flushes
  pending ops, so devices still converge.
- All annotation coordinates are stored in **PDF user space** (points, origin
  bottom-left), so they are zoom- and device-independent.

## Stack

| Part     | Tech                                                        |
| -------- | ----------------------------------------------------------- |
| Backend  | Go, gin, gorm (sqlite by default, postgres via env), gorilla/websocket |
| Frontend | SvelteKit 2 + Svelte 5 (runes), pdf.js (legacy build, iPad-safe), TypeScript |
| Deploy   | Docker + docker compose                                     |

## Publishing Docker images

`.github/workflows/ci.yml` runs tests on every push/PR and, on every push to
`main`, builds and pushes images to GHCR tagged `:latest` and `:<short-sha>`
(via `make build` / `make push`):

- `ghcr.io/timsgarage/document-tracker/backend`
- `ghcr.io/timsgarage/document-tracker/frontend`

The frontend image installs `@timsgarage/svelte-auth` from GitHub Packages, so
the workflow needs an `NPM_TOKEN` repository secret with `read:packages`
scope (passed to docker as the `npm_token` build secret). Use
`docker-compose.example.yml` as the deployment template for the published
images.

## Run with docker compose

```bash
cp .env.example .env       # set API_URL to the URL browsers use to reach the backend
docker compose up --build
```

- Frontend: http://localhost:3000
- Backend API: http://localhost:8080/api/health

> On a homeserver, set `API_URL=http://<server-ip>:8080` in `.env` so the
> browser can reach the backend directly (REST + WebSocket). The frontend
> reads it at runtime via `/config.js` — no rebuild needed.

Data (sqlite db + uploaded PDFs) persists in the `backend-data` volume.

## Develop locally

```bash
# backend
cd backend && go run .          # :8080 on all interfaces, data in ./data

# frontend
cd frontend && npm install && npm run dev   # :5173, exposed on the LAN (--host)
```

> Prefer `make dev` from the repo root: it also exports `FRONTEND_URL` and
> `CORS_ORIGIN` for the frontend origin, which the backend needs for the login
> redirect and credentialed CORS. Running `npm run dev` / `go run .` directly
> skips those — set them yourself if you do.

### Test on your iPad against the laptop dev server (no homeserver needed)

Yes — as long as the iPad and laptop are on the same network, you can test
live sync between them without deploying anywhere:

```bash
# 1. laptop: find its LAN IP
ipconfig getifaddr en0        # macOS, e.g. 192.168.1.42

# 2. laptop: start the backend (listens on 0.0.0.0:8080)
cd backend && go run .

# 3. laptop: start the frontend — no API_URL needed anymore: if the page is
#    opened via the LAN IP, the API host is derived from the page's host
cd frontend && npm run dev -- --host
# (or simply: make dev from the repo root — it binds --host already)

# 4. iPad (same Wi-Fi): open
http://192.168.1.42:5173
```

The frontend serves `/config.js` from the `API_URL` env var at runtime, so the
iPad's browser connects REST + WebSocket directly to `http://<laptop-ip>:8080`.
Accept the macOS firewall prompt for incoming connections if it appears.
Open the same document on both devices and draw — it syncs live.

(Same idea with docker on the laptop: `API_URL=http://<laptop-ip>:8080 docker compose up --build`,
then open `http://<laptop-ip>:3000` on the iPad.)

## Tests

```bash
cd backend  && go test ./... -count=1 -race     # REST CRUD, folders/tags, WS live sync
cd frontend && npm test                          # vitest: sync reducer, geometry, tree, api
cd frontend && npm run check                     # svelte-check (types)
```

Backend tests cover: folder tree CRUD + cycle protection, tag CRUD + uniqueness,
document upload (multipart, validation, 100 MiB limit) / list filters /
patch / delete (file removed), tag attach/detach, annotation REST upsert &
validation, file serving, and **two-client WebSocket live sync** (op broadcast
to both clients, persistence, snapshot to late joiners, delete propagation,
concurrent same-id writes).

## API

REST (all under `/api`):

| Method | Path | Description |
| --- | --- | --- |
| GET | `/health` | liveness |
| POST | `/documents` | multipart upload: `file`, `title?`, `folderId?`, `tagIds?` |
| GET | `/documents?folderId=&tagId=&q=` | list (`folderId=unfiled` for no folder) |
| GET/PATCH/DELETE | `/documents/:id` | get / update (`title`, `folderId`; `0` = unfile) / delete |
| POST/DELETE | `/documents/:id/tags/:tagId` | attach / detach tag |
| GET | `/files/:id` | stream the PDF (`application/pdf`, inline) |
| GET/POST/PATCH/DELETE | `/folders`, `/folders/:id` | folder CRUD (nested via `parentId`) |
| GET/POST/PATCH/DELETE | `/tags`, `/tags/:id` | tag CRUD |
| GET/PUT | `/documents/:id/annotations` | REST snapshot / bulk upsert |
| DELETE | `/documents/:id/annotations/:annotationId` | delete one op |
| GET | `/ws?docId=` | **WebSocket** live-sync room |

WebSocket protocol (JSON envelopes):

```
server -> client: {type:"welcome", clientId} {type:"snapshot", ops:[...]} {type:"op", op}
                  {type:"delete", id} {type:"presence", count} {type:"pong"} {type:"error", error}
client -> server: {type:"op", op:{id, kind, page, data, clientId?}}   kind: stroke|highlight|text
                  {type:"delete", id}  {type:"ping"}
```

Annotation `data` payloads (coordinates in PDF points):

```jsonc
// stroke
{ "points": [[x, y], ...], "color": "#dc2626", "width": 2 }
// highlight — quads: [ulx,uly, urx,ury, lrx,lry, llx,lly] per text line
{ "quads": [[...8 numbers...]], "color": "#fde047" }
// text note — x,y = snapped baseline start
{ "x": 72, "y": 700, "text": "check this", "color": "#111827", "size": 12 }
```

## Auth

Auth is intentionally stubbed: `internal/api/server.go` `authStub()` reads the
`X-User-Id` header (default `local-user`). Plug your third-party integration
(OIDC, forward-auth, API keys) into that middleware — it already runs on every
route including the WebSocket upgrade.

## Switching to postgres

```yaml
# docker-compose.yml (backend service)
DB_DRIVER: postgres
DATABASE_URL: postgres://documentos:secret@postgres:5432/documentos?sslmode=disable
```

The gorm models are driver-agnostic; only the dialector changes.
