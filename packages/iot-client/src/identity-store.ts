/** Where the Cognito identity id lives between connects. Credentials are never stored. */
export interface IdentityStore {
  get(): Promise<string | undefined>;
  set(identityId: string): Promise<void>;
}

/** Provisional (OPEN_QUESTIONS Q48): database `kohra`, object store `kv`, key `identityId`. */
const DB_NAME = 'kohra';
const DB_VERSION = 1;
const OBJECT_STORE = 'kv';
const IDENTITY_KEY = 'identityId';

export function memoryIdentityStore(): IdentityStore {
  let value: string | undefined;
  return {
    get: () => Promise.resolve(value),
    set: (identityId) => {
      value = identityId;
      return Promise.resolve();
    },
  };
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function openDb(factory: IDBFactory): Promise<IDBDatabase> {
  const request = factory.open(DB_NAME, DB_VERSION);
  request.onupgradeneeded = () => {
    if (!request.result.objectStoreNames.contains(OBJECT_STORE)) {
      request.result.createObjectStore(OBJECT_STORE);
    }
  };
  return done(request);
}

/** The browser keeps one identity across reloads (TD 12.4). */
export function indexedDbIdentityStore(factory: IDBFactory = indexedDB): IdentityStore {
  const withStore = async <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await openDb(factory);
    try {
      return await done(run(db.transaction(OBJECT_STORE, mode).objectStore(OBJECT_STORE)));
    } finally {
      db.close();
    }
  };
  return {
    async get() {
      const value: unknown = await withStore('readonly', (s) => s.get(IDENTITY_KEY));
      return typeof value === 'string' ? value : undefined;
    },
    async set(identityId) {
      await withStore('readwrite', (s) => s.put(identityId, IDENTITY_KEY));
    },
  };
}

/** IndexedDB in a browser; in Node, memory for the life of the client (provisional Q48). */
export function defaultIdentityStore(): IdentityStore {
  return typeof indexedDB === 'undefined' ? memoryIdentityStore() : indexedDbIdentityStore();
}
