// IndexedDB wrapper for offline data persistence.
// Stores: documents metadata, folders, tags, annotations, PDF blobs, auth session.
// No-ops gracefully in non-browser environments (tests, SSR).

const DB_NAME = 'documentos-offline';
const DB_VERSION = 1;

/**
 * Object-store names — defined HERE, once. db.ts creates them in
 * onupgradeneeded; offline/store.ts imports them as STORE. Never hardcode
 * a store name anywhere else: a schema change must touch one file only.
 */
export const STORES = {
  documents: 'documents',
  folders: 'folders',
  tags: 'tags',
  annotations: 'annotations',
  pdfBlobs: 'pdf-blobs',
  pendingOps: 'pending-ops',
  authSession: 'auth-session',
  positions: 'positions'
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function hasIDB(): boolean {
  return typeof indexedDB !== 'undefined';
}

/**
 * Deep-copy a value into a structured-cloneable plain form.
 * Svelte 5 `$state` wraps assigned objects/arrays in reactive proxies, and
 * proxies (at ANY depth) make IDBObjectStore.put throw DataCloneError.
 * Built-ins that are natively cloneable (Blob, ArrayBuffer, typed arrays,
 * Date, Map, Set, RegExp) are passed through untouched.
 */
export function cloneable<T>(value: T, seen = new WeakMap<object, unknown>()): T {
  if (value === null || typeof value !== 'object') return value;
  const v = value as unknown as object;
  if (
    v instanceof Blob ||
    v instanceof ArrayBuffer ||
    ArrayBuffer.isView(v) ||
    v instanceof Date ||
    v instanceof RegExp ||
    v instanceof Map ||
    v instanceof Set
  ) {
    return value;
  }
  const prior = seen.get(v);
  if (prior) return prior as T;
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    seen.set(v, out);
    for (const item of v) out.push(cloneable(item, seen));
    return out as T;
  }
  const out: Record<string, unknown> = {};
  seen.set(v, out);
  for (const [k, val] of Object.entries(v)) {
    if (typeof val === 'function' || val === undefined) continue;
    out[k] = cloneable(val, seen);
  }
  return out as T;
}

function openDB(): Promise<IDBDatabase> {
  if (!hasIDB()) return Promise.reject(new Error('IndexedDB not available'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const create = (name: string, keyPath: string, autoIncrement = false) => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath, autoIncrement });
        }
      };
      create(STORES.documents, 'id');
      create(STORES.folders, 'id');
      create(STORES.tags, 'id');
      if (!db.objectStoreNames.contains(STORES.annotations)) {
        const store = db.createObjectStore(STORES.annotations, { keyPath: 'id' });
        store.createIndex('docId', 'docId', { unique: false });
      }
      create(STORES.pdfBlobs, 'docId');
      create(STORES.pendingOps, 'id', true);
      create(STORES.authSession, 'key');
      create(STORES.positions, 'docId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function tx(store: string, mode: IDBTransactionMode): Promise<IDBObjectStore> {
  const db = await openDB();
  return db.transaction(store, mode).objectStore(store);
}

export const offlineDB = {
  async get<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
    if (!hasIDB()) return undefined;
    try {
      const s = await tx(store, 'readonly');
      return new Promise((resolve, reject) => {
        const req = s.get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return undefined;
    }
  },

  async getAll<T>(store: string): Promise<T[]> {
    if (!hasIDB()) return [];
    try {
      const s = await tx(store, 'readonly');
      return new Promise((resolve, reject) => {
        const req = s.getAll();
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  },

  async getByIndex<T>(store: string, index: string, value: IDBValidKey): Promise<T[]> {
    if (!hasIDB()) return [];
    try {
      const s = await tx(store, 'readonly');
      return new Promise((resolve, reject) => {
        const req = s.index(index).getAll(value);
        req.onsuccess = () => resolve(req.result as T[]);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  },

  async put(store: string, value: unknown): Promise<void> {
    if (!hasIDB()) return;
    try {
      const s = await tx(store, 'readwrite');
      return new Promise((resolve, reject) => {
        const req = s.put(cloneable(value));
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      /* no-op */
    }
  },

  async putMany(store: string, values: unknown[]): Promise<void> {
    if (!hasIDB()) return;
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readwrite');
        const s = t.objectStore(store);
        for (const v of values) s.put(cloneable(v));
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
    } catch {
      /* no-op */
    }
  },

  async delete(store: string, key: IDBValidKey): Promise<void> {
    if (!hasIDB()) return;
    try {
      const s = await tx(store, 'readwrite');
      return new Promise((resolve, reject) => {
        const req = s.delete(key);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      /* no-op */
    }
  },

  async clear(store: string): Promise<void> {
    if (!hasIDB()) return;
    try {
      const s = await tx(store, 'readwrite');
      return new Promise((resolve, reject) => {
        const req = s.clear();
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch {
      /* no-op */
    }
  }
};
