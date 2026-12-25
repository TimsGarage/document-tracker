import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyDelete,
  applyOp,
  applySnapshot,
  DocSync,
  type OpMap
} from '../src/lib/sync';
import type { AnnotationOp } from '../src/lib/types';
import { __setApiBase } from '../src/lib/api';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  __setApiBase(null);
});

const op = (id: string, updatedAt: string, text = id): AnnotationOp => ({
  id,
  docId: 1,
  kind: 'text',
  page: 1,
  data: { x: 0, y: 0, text, color: '#000', size: 12 },
  updatedAt
});

describe('op reducer (LWW)', () => {
  it('applySnapshot builds a map', () => {
    const m = applySnapshot([op('a', '2024-01-01T00:00:00Z'), op('b', '2024-01-02T00:00:00Z')]);
    expect(m.size).toBe(2);
    expect(m.get('a')?.id).toBe('a');
  });

  it('newer updatedAt wins', () => {
    let m: OpMap = applySnapshot([op('a', '2024-01-01T00:00:00Z', 'old')]);
    m = applyOp(m, op('a', '2024-06-01T00:00:00Z', 'new'));
    expect((m.get('a')!.data as { text: string }).text).toBe('new');
  });

  it('older updatedAt is ignored (out-of-order delivery)', () => {
    let m: OpMap = applySnapshot([op('a', '2024-06-01T00:00:00Z', 'new')]);
    m = applyOp(m, op('a', '2024-01-01T00:00:00Z', 'old'));
    expect((m.get('a')!.data as { text: string }).text).toBe('new');
  });

  it('ties break deterministically by id so all clients converge', () => {
    const t = '2024-01-01T00:00:00Z';
    let m1: OpMap = applyOp(applySnapshot([]), op('aaa', t, 'from-aaa'));
    m1 = applyOp(m1, op('bbb', t, 'from-bbb'));
    let m2: OpMap = applyOp(applySnapshot([]), op('bbb', t, 'from-bbb'));
    m2 = applyOp(m2, op('aaa', t, 'from-aaa'));
    expect(m1.get('aaa')).toEqual(m2.get('aaa'));
    expect(m1.get('bbb')).toEqual(m2.get('bbb'));
  });

  it('applyDelete removes the op and returns a new map', () => {
    const m = applySnapshot([op('a', '2024-01-01T00:00:00Z'), op('b', '2024-01-01T00:00:00Z')]);
    const m2 = applyDelete(m, 'a');
    expect(m2.has('a')).toBe(false);
    expect(m2.has('b')).toBe(true);
    expect(m.has('a')).toBe(true); // original untouched
  });
});

// ---------- DocSync over a fake socket ----------

class FakeSocket {
  static instances: FakeSocket[] = [];
  sent: unknown[] = [];
  readyState = 0;
  onopen: ((ev: unknown) => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: ((ev: unknown) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  closed = false;

  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({});
  }
  // test helpers
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }
  emit(msg: unknown) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
}

function makeSync(handlers: { ops?: OpMap; presence?: number; status?: string } = {}) {
  FakeSocket.instances = [];
  const sync = new DocSync(
    7,
    {
      onOps: (m) => (handlers.ops = m),
      onPresence: (n) => (handlers.presence = n),
      onStatus: (s) => (handlers.status = s)
    },
    (url) => new FakeSocket(url) as unknown as WebSocket
  );
  sync.connect();
  const sock = FakeSocket.instances[0];
  return { sync, sock };
}

describe('DocSync', () => {
  it('connects to the right url and reports status', () => {
    const h: { status?: string } = {};
    const { sock } = makeSync(h);
    expect(sock.url).toBe('ws://localhost:8080/api/ws?docId=7');
    expect(h.status).toBe('connecting');
    sock.open();
    expect(h.status).toBe('live');
  });

  it('applies snapshot, op, delete and presence messages', () => {
    const h: { ops?: OpMap; presence?: number } = {};
    const { sock } = makeSync(h);
    sock.open();
    sock.emit({ type: 'welcome', clientId: 'srv' });
    sock.emit({ type: 'snapshot', ops: [op('a', '2024-01-01T00:00:00Z')] });
    expect(h.ops?.size).toBe(1);
    sock.emit({ type: 'op', op: op('b', '2024-01-02T00:00:00Z') });
    expect(h.ops?.size).toBe(2);
    sock.emit({ type: 'presence', count: 3 });
    expect(h.presence).toBe(3);
    sock.emit({ type: 'delete', id: 'a' });
    expect(h.ops?.has('a')).toBe(false);
    expect(h.ops?.size).toBe(1);
  });

  it('sendOp applies optimistically and sends the op over the socket', () => {
    const h: { ops?: OpMap } = {};
    const { sync, sock } = makeSync(h);
    sock.open();
    sync.sendOp({ id: 'x', kind: 'stroke', page: 2, data: { points: [[1, 2]] } });
    expect(h.ops?.get('x')?.docId).toBe(7);
    expect(h.ops?.get('x')?.updatedAt).toBeTruthy();
    const sent = sock.sent.find((m) => (m as { type: string }).type === 'op') as {
      op: AnnotationOp;
    };
    expect(sent.op.id).toBe('x');
    expect(sent.op.kind).toBe('stroke');
  });

  it('server echo with newer updatedAt replaces the optimistic op', () => {
    const h: { ops?: OpMap } = {};
    const { sync, sock } = makeSync(h);
    sock.open();
    sync.sendOp({ id: 'x', kind: 'text', page: 1, data: { text: 'local' } });
    sock.emit({ type: 'op', op: op('x', '2999-01-01T00:00:00Z', 'server') });
    expect((h.ops?.get('x')!.data as { text: string }).text).toBe('server');
  });

  it('sendDelete removes locally and notifies the server', () => {
    const h: { ops?: OpMap } = {};
    const { sync, sock } = makeSync(h);
    sock.open();
    sock.emit({ type: 'snapshot', ops: [op('a', '2024-01-01T00:00:00Z')] });
    sync.sendDelete('a');
    expect(h.ops?.has('a')).toBe(false);
    expect(sock.sent.some((m) => (m as { type: string; id?: string }).type === 'delete' && (m as { id: string }).id === 'a')).toBe(true);
  });

  it('close stops reconnects and closes the socket', () => {
    const { sync, sock } = makeSync();
    sock.open();
    sync.close();
    expect(sock.closed).toBe(true);
  });

  it('ops sent while offline are kept, merged into the snapshot and re-sent on reconnect', () => {
    const h: { ops?: OpMap } = {};
    const { sync, sock } = makeSync(h);
    // socket NOT open yet: send goes to pending
    sync.sendOp({ id: 'local-1', kind: 'stroke', page: 1, data: { points: [[1, 1]] } });
    expect(h.ops?.has('local-1')).toBe(true);
    expect(sock.sent).toHaveLength(0);
    // connect and receive a snapshot that only has the server-side op
    sock.open();
    sock.emit({ type: 'snapshot', ops: [op('server-1', '2024-01-01T00:00:00Z')] });
    // local op survived the snapshot merge, server op present too
    expect(h.ops?.has('local-1')).toBe(true);
    expect(h.ops?.has('server-1')).toBe(true);
    // and the pending op was re-sent over the now-open socket
    const resent = sock.sent.find((m) => (m as { type: string }).type === 'op') as { op: AnnotationOp };
    expect(resent.op.id).toBe('local-1');
    // the server echo clears the pending queue
    sock.emit({ type: 'op', op: { ...op('local-1', '2024-02-01T00:00:00Z') } });
    sync.sendOp({ id: 'local-2', kind: 'text', page: 1, data: { text: 'x' } });
    const resent2 = sock.sent.filter((m) => (m as { type: string }).type === 'op');
    expect(resent2.some((m) => (m as { op: AnnotationOp }).op.id === 'local-2')).toBe(true);
  });

  it('deletes sent while offline are re-sent after reconnect', () => {
    const h: { ops?: OpMap } = {};
    const { sync, sock } = makeSync(h);
    sock.open();
    sock.emit({ type: 'snapshot', ops: [op('a', '2024-01-01T00:00:00Z')] });
    sock.close(); // go offline
    sync.sendDelete('a');
    expect(h.ops?.has('a')).toBe(false);
    // reconnect: new socket, snapshot without 'a'
    const sock2 = FakeSocket.instances[FakeSocket.instances.length - 1];
    sock2.open();
    sock2.emit({ type: 'snapshot', ops: [] });
    const del = sock2.sent.find((m) => (m as { type: string }).type === 'delete') as { id: string };
    expect(del.id).toBe('a');
  });

  it('while offline, REST polling merges server ops and flushes pending via REST', async () => {
    vi.useFakeTimers();
    __setApiBase('http://x:1');
    const fetchSpy = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/api/documents/7/annotations') && method === 'GET') {
        return new Response(JSON.stringify([op('from-other-device', '2024-03-01T00:00:00Z')]), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      if (url.endsWith('/api/documents/7/annotations') && method === 'PUT') {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        });
      }
      return new Response('null', { status: 204 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const h: { ops?: OpMap; status?: string } = {};
    const { sync, sock } = makeSync(h);
    sock.open();
    sock.emit({ type: 'snapshot', ops: [] });
    sync.sendOp({ id: 'pending-1', kind: 'stroke', page: 1, data: { points: [[0, 0]] } });
    expect(sock.sent.some((m) => (m as { op?: AnnotationOp }).op?.id === 'pending-1')).toBe(true);
    // go offline
    sock.close();
    expect(h.status).toBe('offline');
    // a new local op while offline -> pending, not sent
    sync.sendOp({ id: 'pending-2', kind: 'text', page: 1, data: { text: 'offline note' } });
    // advance past one poll interval
    await vi.advanceTimersByTimeAsync(2100);
    // server op merged in, local pending ops kept
    expect(h.ops?.has('from-other-device')).toBe(true);
    expect(h.ops?.has('pending-1')).toBe(true);
    expect(h.ops?.has('pending-2')).toBe(true);
    // pending ops flushed via REST PUT
    const puts = fetchSpy.mock.calls.filter(
      (c) => String(c[0]).endsWith('/api/documents/7/annotations') && (c[1]?.method ?? 'GET') === 'PUT'
    );
    expect(puts.length).toBeGreaterThan(0);
    const body = JSON.parse((puts[puts.length - 1][1] as RequestInit).body as string) as AnnotationOp[];
    expect(body.some((o) => o.id === 'pending-2')).toBe(true);
    sync.close();
  });
});

  it('backs off to 60s after repeated failures instead of hammering every 5s', () => {
    vi.useFakeTimers();
    const { sock } = makeSync({});
    // Each close schedules the next reconnect; measure the delay by advancing
    // fake time and counting new socket instances.
    const expectRetryAfter = (ms: number) => {
      const before = FakeSocket.instances.length;
      vi.advanceTimersByTime(ms - 1);
      expect(FakeSocket.instances.length).toBe(before);
      vi.advanceTimersByTime(1);
      expect(FakeSocket.instances.length).toBe(before + 1);
      // fail the new socket so the next retry is scheduled
      FakeSocket.instances[before].close();
    };
    sock.close();
    expectRetryAfter(500);
    expectRetryAfter(1000);
    expectRetryAfter(2000);
    expectRetryAfter(4000);
    // 5th failure onwards: calm 60s rhythm, not a 5s hammer loop
    expectRetryAfter(60000);
    expectRetryAfter(60000);
  });

  it('resets the failure count on a successful reconnect', () => {
    vi.useFakeTimers();
    const { sock } = makeSync({});
    sock.close();
    vi.advanceTimersByTime(500);
    const s2 = FakeSocket.instances[1];
    s2.open(); // successful reconnect resets failures
    s2.close();
    // first failure after reset: back to the 500ms fast retry
    const before = FakeSocket.instances.length;
    vi.advanceTimersByTime(499);
    expect(FakeSocket.instances.length).toBe(before);
    vi.advanceTimersByTime(1);
    expect(FakeSocket.instances.length).toBe(before + 1);
  });

  it('REPRO studio bug: error envelope without op id + empty snapshot must fall back to REST, not sit at zero ops', async () => {
    // Server side (proven by backend test TestSnapshotSurvivesPoisonRow): when
    // ListAnnotations fails (e.g. one unscannable row), the WS handler sends
    //   {"type":"error","error":"failed to load snapshot"}   (no op id)
    //   {"type":"snapshot","ops":null}
    // The production symptom was: pill "connected", zero annotations, new
    // notes vanish on reopen. This test asserts the client recovers via REST.
    __setApiBase('http://x:1');
    const fetchSpy = vi.fn(async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/documents/7/annotations') && (init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify([
          op('rest-a', '2024-03-01T00:00:00Z'),
          op('rest-b', '2024-03-01T00:00:01Z')
        ]), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('null', { status: 204 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const h: { ops?: OpMap } = {};
    const { sock } = makeSync(h);
    sock.open();
    sock.emit({ type: 'welcome', clientId: 'srv' });
    // the failure sequence from the server:
    sock.emit({ type: 'error', error: 'failed to load snapshot' });
    sock.emit({ type: 'snapshot', ops: null });

    // client must recover via REST instead of sitting at zero ops
    await vi.waitFor(() => {
      expect(h.ops?.size).toBe(2);
    }, { timeout: 3000 });
    expect(h.ops?.has('rest-a')).toBe(true);
  });
