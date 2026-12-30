import type { AnnotationOp } from './types';
import { deleteAnnotation, listAnnotations, upsertAnnotations, wsBase } from './api-offline';
import { queuePendingOp, isOnline, cacheAnnotation, removeCachedAnnotation } from './offline/store';
import { apiBase } from './api';
import { uid } from './util';

/**
 * Client-side state of a document's annotations: map id -> op.
 * Conflict resolution is last-write-wins on the server-stamped `updatedAt`.
 */
export type OpMap = Map<string, AnnotationOp>;

function wins(challenger: AnnotationOp, current: AnnotationOp): boolean {
  const ct = Date.parse(challenger.updatedAt);
  const bt = Date.parse(current.updatedAt);
  if (Number.isNaN(ct) || Number.isNaN(bt)) return true;
  if (ct !== bt) return ct > bt;
  // tie-break deterministically by id so all clients converge
  return challenger.id >= current.id;
}

function setOp(m: OpMap, op: AnnotationOp): void {
  const cur = m.get(op.id);
  if (cur && !wins(op, cur)) return;
  m.set(op.id, op);
}

/** Build state from a server snapshot. */
export function applySnapshot(ops: AnnotationOp[]): OpMap {
  const m: OpMap = new Map();
  for (const op of ops) setOp(m, op);
  return m;
}

/** Apply one op (returns a new map for reactive frameworks). */
export function applyOp(state: OpMap, op: AnnotationOp): OpMap {
  const next: OpMap = new Map(state);
  setOp(next, op);
  return next;
}

/** Apply a deletion (returns a new map). */
export function applyDelete(state: OpMap, id: string): OpMap {
  const next: OpMap = new Map(state);
  next.delete(id);
  return next;
}

export type SyncStatus = 'connecting' | 'live' | 'offline';

export interface SyncHandlers {
  onOps(ops: OpMap): void;
  onPresence(count: number): void;
  onStatus(status: SyncStatus): void;
}

export type SocketFactory = (url: string) => WebSocket;

interface ServerEnvelope {
  type: string;
  op?: AnnotationOp;
  ops?: AnnotationOp[];
  id?: string;
  docId?: number;
  count?: number;
  clientId?: string;
  error?: string;
}

interface PendingEntry {
  deleted?: boolean;
  op?: AnnotationOp;
}

const POLL_INTERVAL_MS = 2000;
/** max queued ops while offline; oldest are dropped beyond this */
const MAX_PENDING = 500;

/**
 * DocSync keeps a local OpMap in sync with the backend over one WebSocket.
 * Outgoing ops are applied optimistically; the server broadcast (with a
 * server-stamped updatedAt) is the authoritative echo.
 *
 * Resilience: ops sent while the socket is down are queued (`pending`),
 * merged into every snapshot and re-sent on reconnect. While offline, a REST
 * poll merges server state (LWW) and flushes pending ops, so devices still
 * converge even if WebSockets are blocked entirely.
 */
export class DocSync {
  private ws: WebSocket | null = null;
  private ops: OpMap = new Map();
  private closed = false;
  private retryMs = 500;
  private failures = 0;
  private pending = new Map<string, PendingEntry>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** true after a connection-level error envelope: the next snapshot is
   *  untrusted (server sends an empty one after a load failure) and must not
   *  wipe local ops — REST poll delivers the truth instead. */
  private snapshotUntrusted = false;
  readonly clientId: string = uid();

  constructor(
    private docId: number,
    private handlers: SyncHandlers,
    private createSocket: SocketFactory = (url) => new WebSocket(url)
  ) {}

  connect(): void {
    this.closed = false;
    this.open();
  }

  private open(): void {
    if (this.closed) return;
    this.handlers.onStatus('connecting');
    // The HttpOnly session cookie is sent automatically on the WS handshake.
    const url = `${wsBase()}/api/ws?docId=${this.docId}`;
    const ws = this.createSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.retryMs = 500;
      this.failures = 0;
      this.stopPoll();
      this.handlers.onStatus('live');
    };
    ws.onmessage = (ev: MessageEvent) => {
      let msg: ServerEnvelope;
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : '');
      } catch {
        return;
      }
      this.handle(msg);
    };
    ws.onclose = () => {
      if (this.closed) return;
      this.handlers.onStatus('offline');
      this.startPoll();
      this.failures++;
      // After repeated failures, back off hard instead of hammering every 5s:
      // the session may be dead (refresh token expired/revoked) and hammering
      // the handshake just spins the "offline → reconnecting" pill. The REST
      // poll keeps annotations converging meanwhile; a genuine 401 on a user
      // action still redirects to login.
      const delay = this.failures >= 5 ? 60000 : this.retryMs;
      this.retryMs = Math.min(this.retryMs * 2, 5000);
      this.retryTimer = setTimeout(() => this.open(), delay);
    };
    ws.onerror = () => {
      // onclose follows; nothing else to do
    };
  }

  private handle(msg: ServerEnvelope): void {
    switch (msg.type) {
      case 'snapshot': {
        if (this.snapshotUntrusted) {
          // Follows a connection-level error: the server could not load the
          // snapshot and sent an empty one. Don't wipe local ops with it —
          // the REST poll triggered by the error delivers the real state.
          this.snapshotUntrusted = false;
          break;
        }
        // merge server snapshot with locally-created ops that never got sent
        let m = applySnapshot(msg.ops ?? []);
        for (const [id, p] of this.pending.entries()) {
          m = p.deleted ? applyDelete(m, id) : applyOp(m, p.op!);
        }
        this.ops = m;
        this.handlers.onOps(this.ops);
        // re-send pending ops now that the socket is up
        if (this.ws && this.ws.readyState === 1) {
          for (const [id, p] of this.pending) {
            this.send(p.deleted ? { type: 'delete', id } : { type: 'op', op: p.op });
          }
        }
        break;
      }
      case 'op':
        if (msg.op) {
          this.pending.delete(msg.op.id); // server ack
          this.ops = applyOp(this.ops, msg.op);
          this.handlers.onOps(this.ops);
        }
        break;
      case 'delete':
        if (msg.id) {
          this.pending.delete(msg.id);
          this.ops = applyDelete(this.ops, msg.id);
          this.handlers.onOps(this.ops);
        }
        break;
      case 'presence':
        this.handlers.onPresence(msg.count ?? 0);
        break;
      default:
        break; // welcome / pong
      case 'error':
        if (msg.id) {
          // server rejected an op (validation/size): roll back the optimistic local copy
          this.pending.delete(msg.id);
          this.ops = applyDelete(this.ops, msg.id);
          this.handlers.onOps(this.ops);
        } else {
          // Connection-level error (e.g. "failed to load snapshot": one
          // unscannable row made ListAnnotations fail). The snapshot that
          // follows is empty, so without a fallback the client sits "live"
          // with zero annotations forever. Mark the snapshot as untrusted and
          // recover via REST (no size/scan limits there).
          this.snapshotUntrusted = true;
          void this.poll();
        }
        break;
    }
  }

  private send(msg: unknown): void {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  /** Send (or update) an annotation op. Optimistically applied locally. */
  sendOp(op: Omit<AnnotationOp, 'docId' | 'updatedAt'> & { updatedAt?: string }): void {
    const full: AnnotationOp = {
      ...op,
      docId: this.docId,
      updatedAt: op.updatedAt ?? new Date().toISOString()
    };
    this.ops = applyOp(this.ops, full);
    this.handlers.onOps(this.ops);
    if (this.ws && this.ws.readyState === 1) {
      this.send({ type: 'op', op: full });
    } else if (!isOnline()) {
      // Device is offline — persist directly to IndexedDB so the op
      // survives app closure. Skips the in-memory queue (which is lost
      // on page unload). The connectivity handler flushes on reconnect.
      void cacheAnnotation(full);
      void queuePendingOp({
        url: `${apiBase()}/api/documents/${this.docId}/annotations`,
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify([full]),
        docId: this.docId,
        opId: full.id
      });
    } else {
      // Online but WS down — in-memory queue, flushed by REST poll or WS reconnect
      this.pending.set(full.id, { op: full });
      if (this.pending.size > MAX_PENDING) {
        const oldest = this.pending.keys().next().value;
        if (oldest) this.pending.delete(oldest);
      }
    }
  }

  /** Delete an annotation by id. */
  sendDelete(id: string): void {
    this.ops = applyDelete(this.ops, id);
    this.handlers.onOps(this.ops);
    if (this.ws && this.ws.readyState === 1) {
      this.send({ type: 'delete', id });
    } else if (!isOnline()) {
      void removeCachedAnnotation(id);
      void queuePendingOp({
        url: `${apiBase()}/api/documents/${this.docId}/annotations/${encodeURIComponent(id)}`,
        method: 'DELETE',
        headers: {},
        docId: this.docId,
        opId: id
      });
    } else {
      this.pending.set(id, { deleted: true });
      if (this.pending.size > MAX_PENDING) {
        const oldest = this.pending.keys().next().value;
        if (oldest) this.pending.delete(oldest);
      }
    }
  }

  // ---------- REST polling fallback (used while the WebSocket is down) ----------

  private startPoll(): void {
    if (this.pollTimer) return;
    // Poll immediately, not after one interval: while offline this REST call
    // is what refreshes an expired session (normal 200 response → browser
    // stores the rotated cookies), so the next WS retry succeeds within ~1s
    // instead of waiting for the first interval tick.
    void this.poll();
    this.pollTimer = setInterval(() => void this.poll(), POLL_INTERVAL_MS);
  }

  private stopPoll(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private async poll(): Promise<void> {
    try {
      const serverOps = await listAnnotations(this.docId);
      let m = this.ops;
      for (const op of serverOps) m = applyOp(m, op); // merge, never wipe local state
      for (const [id, p] of this.pending.entries()) {
        m = p.deleted ? applyDelete(m, id) : applyOp(m, p.op!);
      }
      this.ops = m;
      this.handlers.onOps(this.ops);
      // flush pending ops over REST
      const upserts = [...this.pending.values()]
        .filter((p) => !p.deleted && p.op)
        .map((p) => p.op!);
      const deletes = [...this.pending.entries()].filter(([, p]) => p.deleted).map(([id]) => id);
      if (upserts.length) {
        await upsertAnnotations(this.docId, upserts);
        upserts.forEach((o) => this.pending.delete(o.id));
      }
      for (const id of deletes) {
        await deleteAnnotation(this.docId, id);
        this.pending.delete(id);
      }
    } catch {
      // still offline; next tick retries
    }
  }

  close(): void {
    this.closed = true;
    this.stopPoll();
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    this.ws?.close();
    this.ws = null;
  }
}
