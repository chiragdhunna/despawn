import type { Rules } from '@despawn/protocol';

/**
 * Keeps one unapproved session across a closed or discarded tab, so the owner can prepare at home
 * or switch to a messaging app and still approve later. The record is encrypted with a key the
 * browser will not export, and it is deleted when the owner approves, cancels or the link ends.
 * The document itself is never stored here.
 */
export interface SessionSecrets {
  readonly id: string;
  readonly ownerToken: string;
  readonly linkSecret: Uint8Array;
  readonly fileKey: Uint8Array;
}

export interface PendingSession extends SessionSecrets {
  readonly ref: string;
  readonly purpose: string;
  readonly atShop: boolean;
  readonly rules: Rules;
  readonly createdAt: number;
}

interface Stored {
  readonly key: CryptoKey;
  readonly iv: Uint8Array;
  readonly data: ArrayBuffer;
  readonly expiresAt: number;
}

const DB = 'despawn-pending';
const STORE = 'session';
const SLOT = 'current';
const LOCK = 'despawn-session';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('storage unavailable'));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = act(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('storage failed'));
    });
  } finally {
    db.close();
  }
}

// Writes run in call order, so a late save can never undo a delete.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T | undefined> {
  const next = queue.then(work).catch(() => undefined); // private mode: the app still works
  queue = next;
  return next;
}

const bytes = (list: unknown): Uint8Array => Uint8Array.from(list as number[]);

export function savePending(p: PendingSession): Promise<unknown> {
  const plain = new TextEncoder().encode(
    JSON.stringify({ ...p, linkSecret: [...p.linkSecret], fileKey: [...p.fileKey] }),
  );
  return enqueue(async () => {
    try {
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ]);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
      const record: Stored = { key, iv, data, expiresAt: p.createdAt + p.rules.linkTtlMs };
      await run('readwrite', (s) => s.put(record, SLOT));
    } finally {
      plain.fill(0);
    }
  });
}

export function clearPending(): Promise<unknown> {
  return enqueue(() => run('readwrite', (s) => s.delete(SLOT)));
}

/** The saved session, unless it expired or another open tab is already using it. */
export async function loadPending(now = Date.now()): Promise<PendingSession | null> {
  const load = async (): Promise<PendingSession | null> => {
    const rec = (await run('readonly', (s) => s.get(SLOT))) as Stored | undefined;
    if (rec === undefined) return null;
    if (now >= rec.expiresAt) {
      await clearPending();
      return null;
    }
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: new Uint8Array(rec.iv) },
      rec.key,
      rec.data,
    );
    const p = JSON.parse(new TextDecoder().decode(plain)) as PendingSession;
    new Uint8Array(plain).fill(0);
    return { ...p, linkSecret: bytes(p.linkSecret), fileKey: bytes(p.fileKey) };
  };
  try {
    if (!('locks' in navigator)) return await load();
    return await navigator.locks.request(LOCK, { ifAvailable: true }, (lock) =>
      lock === null ? null : load(),
    );
  } catch {
    await clearPending(); // unreadable record
    return null;
  }
}

/** Marks this tab as the one running a session. Returns the release function. */
export function holdSession(): () => void {
  let release = (): void => undefined;
  if ('locks' in navigator) {
    const held = new Promise<void>((resolve) => (release = resolve));
    void navigator.locks.request(LOCK, () => held).catch(() => undefined);
  }
  return () => release();
}
