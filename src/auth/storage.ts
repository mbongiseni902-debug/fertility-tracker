// Auth storage adapter — extends StorageAdapter for auth entities
import { StorageAdapter, EntityKind, StoredEntity } from '../state/manager';
import type { User, Session } from './auth';

export type AuthEntityKind = 'auth-user' | 'auth-session' | 'auth-rate-limit';

export interface AuthStorageAdapter extends StorageAdapter {
  kind: string;
  list<T extends StoredEntity>(entity: AuthEntityKind): Promise<T[]>;
  get<T extends StoredEntity>(entity: AuthEntityKind, id: string): Promise<T | null>;
  put<T extends StoredEntity>(entity: AuthEntityKind, record: T): Promise<void>;
  del(entity: AuthEntityKind, id: string): Promise<void>;
  batchPut<T extends StoredEntity>(entity: AuthEntityKind, records: T[]): Promise<void>;
  sync(): Promise<{ pushed: number; pulled: number }>;
  isAvailable(): Promise<boolean>;
}

export class MemoryAuthStorageAdapter implements AuthStorageAdapter {
  kind = 'memory-auth';
  private store = new Map<AuthEntityKind, Map<string, StoredEntity>>();

  private bucket(entity: AuthEntityKind) {
    if (!this.store.has(entity)) this.store.set(entity, new Map());
    return this.store.get(entity)!;
  }

  async list<T extends StoredEntity>(entity: AuthEntityKind): Promise<T[]> {
    return Array.from(this.bucket(entity).values()) as T[];
  }

  async get<T extends StoredEntity>(entity: AuthEntityKind, id: string): Promise<T | null> {
    return (this.bucket(entity).get(id) ?? null) as T | null;
  }

  async put<T extends StoredEntity>(entity: AuthEntityKind, record: T): Promise<void> {
    this.bucket(entity).set(record.id, record);
  }

  async del(entity: AuthEntityKind, id: string): Promise<void> {
    this.bucket(entity).delete(id);
  }

  async batchPut<T extends StoredEntity>(entity: AuthEntityKind, records: T[]): Promise<void> {
    const b = this.bucket(entity);
    for (const r of records) b.set(r.id, r);
  }

  async sync(): Promise<{ pushed: number; pulled: number }> {
    return { pushed: 0, pulled: 0 };
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }
}

export class IndexedDBAuthStorageAdapter implements AuthStorageAdapter {
  kind = 'indexeddb-auth';
  private dbName = 'FertilityTrackerAuth';
  private version = 1;
  private db: IDBDatabase | null = null;

  private async openDB(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.dbName, this.version);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        this.db = request.result;
        resolve(this.db);
      };
      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        for (const storeName of ['auth-user', 'auth-session', 'auth-rate-limit']) {
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: 'id' });
          }
        }
      };
    });
  }

  private async withStore<T>(entity: AuthEntityKind, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    const db = await this.openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(entity, mode);
      const store = transaction.objectStore(entity);
      transaction.oncomplete = () => resolve;
      transaction.onerror = () => reject(transaction.error);
      fn(store).then(resolve).catch(reject);
    });
  }

  async list<T extends StoredEntity>(entity: AuthEntityKind): Promise<T[]> {
    return this.withStore(entity, 'readonly', (store) => new Promise((resolve, reject) => {
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result as T[]);
      request.onerror = () => reject(request.error);
    }));
  }

  async get<T extends StoredEntity>(entity: AuthEntityKind, id: string): Promise<T | null> {
    return this.withStore(entity, 'readonly', (store) => new Promise((resolve, reject) => {
      const request = store.get(id);
      request.onsuccess = () => resolve((request.result ?? null) as T | null);
      request.onerror = () => reject(request.error);
    }));
  }

  async put<T extends StoredEntity>(entity: AuthEntityKind, record: T): Promise<void> {
    await this.withStore(entity, 'readwrite', (store) => new Promise((resolve, reject) => {
      const request = store.put(record);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    }));
  }

  async del(entity: AuthEntityKind, id: string): Promise<void> {
    await this.withStore(entity, 'readwrite', (store) => new Promise((resolve, reject) => {
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    }));
  }

  async batchPut<T extends StoredEntity>(entity: AuthEntityKind, records: T[]): Promise<void> {
    await this.withStore(entity, 'readwrite', (store) => {
      for (const r of records) store.put(r);
      return Promise.resolve();
    });
  }

  async sync(): Promise<{ pushed: number; pulled: number }> {
    return { pushed: 0, pulled: 0 };
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.openDB();
      return true;
    } catch {
      return false;
    }
  }
}

export function createAuthStorageAdapter(type: 'memory' | 'indexeddb' = 'indexeddb'): AuthStorageAdapter {
  if (type === 'memory' || typeof window === 'undefined' || !window.indexedDB) {
    return new MemoryAuthStorageAdapter();
  }
  return new IndexedDBAuthStorageAdapter();
}