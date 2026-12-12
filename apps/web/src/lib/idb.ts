// A tiny key/value store in IndexedDB for scanned tiles, so earlier scans load instantly and
// work offline. Falls back to memory when IndexedDB is not available.
const mem = new Map<string, unknown>();
let dbp: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  if (dbp) return dbp;
  dbp = new Promise((ok) => {
    try {
      const rq = indexedDB.open('spotfinder', 1);
      rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
      rq.onsuccess = () => ok(rq.result);
      rq.onerror = () => ok(null);
    } catch {
      ok(null);
    }
  });
  return dbp;
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
  const d = await db();
  if (!d) return mem.get(key) as T | undefined;
  return new Promise((ok) => {
    try {
      const rq = d.transaction('kv').objectStore('kv').get(key);
      rq.onsuccess = () => ok(rq.result as T | undefined);
      rq.onerror = () => ok(undefined);
    } catch {
      ok(undefined);
    }
  });
}

export async function idbSet(key: string, v: unknown): Promise<void> {
  const d = await db();
  if (!d) {
    mem.set(key, v);
    return;
  }
  return new Promise((ok) => {
    try {
      const tx = d.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(v, key);
      tx.oncomplete = () => ok();
      tx.onerror = () => ok();
    } catch {
      ok();
    }
  });
}

export async function idbKeys(): Promise<string[]> {
  const d = await db();
  if (!d) return [...mem.keys()];
  return new Promise((ok) => {
    try {
      const rq = d.transaction('kv').objectStore('kv').getAllKeys();
      rq.onsuccess = () => ok(rq.result as string[]);
      rq.onerror = () => ok([]);
    } catch {
      ok([]);
    }
  });
}

export async function idbDel(key: string): Promise<void> {
  const d = await db();
  if (!d) {
    mem.delete(key);
    return;
  }
  return new Promise((ok) => {
    try {
      const tx = d.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = () => ok();
      tx.onerror = () => ok();
    } catch {
      ok();
    }
  });
}
