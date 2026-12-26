// IndexedDB wrapper for offline data persistence.
// Stores: documents metadata, folders, tags, annotations, PDF blobs, auth session.
// No-ops gracefully in non-browser environments (tests, SSR).

const DB_NAME = 'documentos-offline';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function hasIDB(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDB(): Promise<IDBDatabase> {
  if (!hasIDB()) return Promise.reject(new Error('IndexedDB not available'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('documents')) {
        db.createObjectStore('documents', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('tags')) {
        db.createObjectStore('tags', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('annotations')) {
        const s = db.createObjectStore('annotations', { keyPath: 'id' });
        s.createIndex('docId', 'docId', { unique: false });
      }
      if (!db.objectStoreNames.contains('pdf-blobs')) {
        db.createObjectStore('pdf-blobs', { keyPath: 'docId' });
      }
      if (!db.objectStoreNames.contains('pending-ops')) {
        db.createObjectStore('pending-ops', { keyPath: 'id', autoIncrement: true });
      }
      if (!db.objectStoreNames.contains('auth-session')) {
        db.createObjectStore('auth-session', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('positions')) {
        db.createObjectStore('positions', { keyPath: 'docId' });
      }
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
    } catch { return undefined; }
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
    } catch { return []; }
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
    } catch { return []; }
  },

  async put(store: string, value: unknown): Promise<void> {
    if (!hasIDB()) return;
    try {
      const s = await tx(store, 'readwrite');
      return new Promise((resolve, reject) => {
        const req = s.put(value);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } catch { /* no-op */ }
  },

  async putMany(store: string, values: unknown[]): Promise<void> {
    if (!hasIDB()) return;
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const t = db.transaction(store, 'readwrite');
        const s = t.objectStore(store);
        for (const v of values) s.put(v);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
      });
    } catch { /* no-op */ }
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
    } catch { /* no-op */ }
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
    } catch { /* no-op */ }
  },
};
