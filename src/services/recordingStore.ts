export interface TakeScoreSummary {
  overallScore: number;
  onPitchPercent: number;
  tuningBiasLabel?: string;
}

export interface StoredTake {
  id: string;
  songName: string;
  createdAt: number;
  durationSec: number;
  startOffsetSec: number;
  mimeType: string;
  blob: Blob;
  scoreSummary?: TakeScoreSummary;
}

const DB_NAME = 'vocalab_recordings_db';
const DB_VERSION = 1;
const STORE_NAME = 'takes';
export const MAX_STORED_TAKES = 15;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_song', 'songName', { unique: false });
        store.createIndex('by_createdAt', 'createdAt', { unique: false });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Failed to open recordings database'));
    };
  });

  return dbPromise;
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * Picks the best supported MediaRecorder MIME type across Android WebView,
 * Chrome, and iOS Safari.
 */
export function getPreferredRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore probe error
    }
  }
  return undefined;
}

export function mimeToExtension(mimeType: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  return 'webm';
}

export async function listAllTakes(): Promise<StoredTake[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const items = await requestToPromise(store.getAll() as IDBRequest<StoredTake[]>);
    await waitForTransaction(tx);
    return (items ?? []).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function listTakesForSong(songName: string): Promise<StoredTake[]> {
  if (!songName) return [];
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const index = tx.objectStore(STORE_NAME).index('by_song');
    const items = await requestToPromise(index.getAll(songName) as IDBRequest<StoredTake[]>);
    await waitForTransaction(tx);
    return (items ?? []).sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

/**
 * Saves a take to IndexedDB and auto-prunes the oldest entries beyond MAX_STORED_TAKES (15).
 * Returns the updated list of takes for that song (newest first).
 */
export async function saveTake(take: StoredTake): Promise<StoredTake[]> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(take);

    const all = await requestToPromise(store.getAll() as IDBRequest<StoredTake[]>);
    if (all.length > MAX_STORED_TAKES) {
      all.sort((a, b) => b.createdAt - a.createdAt);
      const overflow = all.slice(MAX_STORED_TAKES);
      for (const old of overflow) {
        store.delete(old.id);
      }
    }

    await waitForTransaction(tx);
    return await listTakesForSong(take.songName);
  } catch {
    return [];
  }
}

export async function deleteTake(id: string): Promise<void> {
  try {
    const db = await openDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    await waitForTransaction(tx);
  } catch {
    // Ignore storage failures
  }
}
