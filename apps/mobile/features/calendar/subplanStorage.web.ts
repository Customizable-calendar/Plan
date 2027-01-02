import {
  decodePackedInt8Vectors,
  encodePackedInt8Vectors,
  type PackedVectorEntry,
  type SubplanEpisode,
  type TaskSubplan,
} from './subplanEngine';

/**
 * 웹/데스크톱 세부 계획 저장소 (IndexedDB `calendar-subplans-v1`, 비가용 시 인메모리 폴백).
 * localStorage(AsyncStorage) 5MB 제한을 쓰지 않아요.
 */

export interface PersistedSubplanSnapshot {
  version: 1;
  episodes: SubplanEpisode[];
  activeSubplans: Record<string, TaskSubplan>;
}

const DB_NAME = 'calendar-subplans-v1';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshots';
const VECTOR_STORE = 'vectors';

const memorySnapshots = new Map<string, PersistedSubplanSnapshot>();
const memoryVectors = new Map<string, Uint8Array<ArrayBuffer>>();
const writeQueues = new Map<string, Promise<unknown>>();
let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function serial<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (writeQueues.get(key) ?? Promise.resolve()).then(task, task);
  writeQueues.set(
    key,
    next.catch(() => {}),
  );
  return next;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
          db.createObjectStore(SNAPSHOT_STORE, { keyPath: 'owner' });
        }
        if (!db.objectStoreNames.contains(VECTOR_STORE)) {
          db.createObjectStore(VECTOR_STORE, { keyPath: 'owner' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
  return cachedDbPromise;
}

function emptySnapshot(): PersistedSubplanSnapshot {
  return { version: 1, episodes: [], activeSubplans: {} };
}

export async function readSubplanSnapshot(owner: string): Promise<PersistedSubplanSnapshot> {
  return serial(`owner:${owner}`, async () => {
    const db = await openDb();
    if (!db) {
      return memorySnapshots.get(owner) ?? emptySnapshot();
    }
    return new Promise<PersistedSubplanSnapshot>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
        const req = tx.objectStore(SNAPSHOT_STORE).get(owner);
        req.onsuccess = () => {
          const record = req.result as
            { owner: string; snapshot?: PersistedSubplanSnapshot } | undefined;
          const snap = record?.snapshot;
          if (snap && Array.isArray(snap.episodes)) {
            resolve({
              version: 1,
              episodes: snap.episodes,
              activeSubplans:
                snap.activeSubplans && typeof snap.activeSubplans === 'object'
                  ? snap.activeSubplans
                  : {},
            });
          } else {
            resolve(emptySnapshot());
          }
        };
        req.onerror = () => resolve(memorySnapshots.get(owner) ?? emptySnapshot());
        tx.onabort = () => resolve(memorySnapshots.get(owner) ?? emptySnapshot());
      } catch {
        resolve(memorySnapshots.get(owner) ?? emptySnapshot());
      }
    });
  });
}

export async function writeSubplanSnapshot(
  owner: string,
  snapshot: PersistedSubplanSnapshot,
): Promise<void> {
  return serial(`owner:${owner}`, async () => {
    memorySnapshots.set(owner, snapshot);
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).put({ owner, snapshot });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

export async function readSubplanVectors(owner: string): Promise<PackedVectorEntry[]> {
  return serial(`owner:${owner}`, async () => {
    const db = await openDb();
    if (!db) {
      const cached = memoryVectors.get(owner);
      return cached ? decodePackedInt8Vectors(cached) : [];
    }
    return new Promise<PackedVectorEntry[]>((resolve) => {
      try {
        const tx = db.transaction(VECTOR_STORE, 'readonly');
        const req = tx.objectStore(VECTOR_STORE).get(owner);
        req.onsuccess = () => {
          const record = req.result as
            { owner: string; bytes?: ArrayBuffer | Uint8Array } | undefined;
          if (!record?.bytes) {
            resolve([]);
            return;
          }
          const bytes =
            record.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record.bytes);
          resolve(decodePackedInt8Vectors(bytes));
        };
        req.onerror = () => resolve([]);
        tx.onabort = () => resolve([]);
      } catch {
        resolve([]);
      }
    });
  });
}

export async function writeSubplanVectors(
  owner: string,
  entries: readonly PackedVectorEntry[],
): Promise<void> {
  return serial(`owner:${owner}`, async () => {
    const packed = encodePackedInt8Vectors(entries);
    memoryVectors.set(owner, packed);
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(VECTOR_STORE, 'readwrite');
        tx.objectStore(VECTOR_STORE).put({ owner, bytes: packed });
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}

export async function clearSubplanOwnerStorage(owner: string): Promise<void> {
  return serial(`owner:${owner}`, async () => {
    memorySnapshots.delete(owner);
    memoryVectors.delete(owner);
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction([SNAPSHOT_STORE, VECTOR_STORE], 'readwrite');
        tx.objectStore(SNAPSHOT_STORE).delete(owner);
        tx.objectStore(VECTOR_STORE).delete(owner);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  });
}
