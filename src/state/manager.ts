// Client state management & swappable storage adapter (Lane A, FT-004)

import {
  Cycle, PeriodDay, FertileWindow, OvulationMarker,
  BBTEntry, CervicalMucusEntry, SymptomEntry, MoodEntry, AIInsightCard,
} from '../schemas/fertility';

// ---- Storage adapter interface (swappable backends) ----

export type StoredEntity =
  | Cycle | PeriodDay | FertileWindow | OvulationMarker
  | BBTEntry | CervicalMucusEntry | SymptomEntry | MoodEntry | AIInsightCard;

export type EntityKind =
  | 'cycle' | 'period-day' | 'fertile-window' | 'ovulation-marker'
  | 'bbt' | 'cervical-mucus' | 'symptom' | 'mood' | 'ai-insight';

export interface StorageAdapter {
  kind: string;
  // Read
  list<T extends StoredEntity>(entity: EntityKind): Promise<T[]>;
  listByUser<T extends StoredEntity>(entity: EntityKind, userId: string): Promise<T[]>;
  get<T extends StoredEntity>(entity: EntityKind, id: string): Promise<T | null>;
  getByUser<T extends StoredEntity>(entity: EntityKind, id: string, userId: string): Promise<T | null>;
  // Write
  put<T extends StoredEntity>(entity: EntityKind, record: T): Promise<void>;
  del(entity: EntityKind, id: string): Promise<void>;
  delByUser(entity: EntityKind, id: string, userId: string): Promise<void>;
  // Batch / sync
  batchPut<T extends StoredEntity>(entity: EntityKind, records: T[]): Promise<void>;
  sync(): Promise<{ pushed: number; pulled: number }>;
  // Health
  isAvailable(): Promise<boolean>;
}

// ---- In-memory adapter (default, testable) ----

export class MemoryStorageAdapter implements StorageAdapter {
  kind = 'memory';
  private store = new Map<EntityKind, Map<string, StoredEntity>>();

  private bucket(entity: EntityKind) {
    if (!this.store.has(entity)) this.store.set(entity, new Map());
    return this.store.get(entity)!;
  }

  async list<T extends StoredEntity>(entity: EntityKind): Promise<T[]> {
    return Array.from(this.bucket(entity).values()) as T[];
  }

  async listByUser<T extends StoredEntity>(entity: EntityKind, userId: string): Promise<T[]> {
    return Array.from(this.bucket(entity).values())
      .filter((e: any) => e.userId === userId) as T[];
  }

  async get<T extends StoredEntity>(entity: EntityKind, id: string): Promise<T | null> {
    return (this.bucket(entity).get(id) ?? null) as T | null;
  }

  async getByUser<T extends StoredEntity>(entity: EntityKind, id: string, userId: string): Promise<T | null> {
    const entity_ = this.bucket(entity).get(id);
    if (entity_ && (entity_ as any).userId === userId) {
      return entity_ as T;
    }
    return null;
  }

  async put<T extends StoredEntity>(entity: EntityKind, record: T): Promise<void> {
    this.bucket(entity).set(record.id, record);
  }

  async del(entity: EntityKind, id: string): Promise<void> {
    this.bucket(entity).delete(id);
  }

  async delByUser(entity: EntityKind, id: string, userId: string): Promise<void> {
    const entity_ = this.bucket(entity).get(id);
    if (entity_ && (entity_ as any).userId === userId) {
      this.bucket(entity).delete(id);
    }
  }

  async batchPut<T extends StoredEntity>(entity: EntityKind, records: T[]): Promise<void> {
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

// ---- Client state manager ----

export interface FertilityState {
  cycles: Cycle[];
  periodDays: PeriodDay[];
  fertileWindows: FertileWindow[];
  ovulationMarkers: OvulationMarker[];
  bbtEntries: BBTEntry[];
  cervicalMucusEntries: CervicalMucusEntry[];
  symptomEntries: SymptomEntry[];
  moodEntries: MoodEntry[];
  aiInsights: AIInsightCard[];
  loaded: boolean;
  error: string | null;
}

export function createInitialState(): FertilityState {
  return {
    cycles: [], periodDays: [], fertileWindows: [], ovulationMarkers: [],
    bbtEntries: [], cervicalMucusEntries: [], symptomEntries: [], moodEntries: [],
    aiInsights: [], loaded: false, error: null,
  };
}

export class FertilityStateManager {
  private state: FertilityState;
  private storage: StorageAdapter;
  private userId: string;
  private listeners: Set<(s: FertilityState) => void> = new Set();

  constructor(storage: StorageAdapter, userId: string) {
    this.storage = storage;
    this.userId = userId;
    this.state = createInitialState();
  }

  getUserId(): string {
    return this.userId;
  }

  getState(): FertilityState {
    return this.state;
  }

  subscribe(fn: (s: FertilityState) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn(this.state);
  }

  async load(): Promise<void> {
    try {
      const [cycles, periodDays, fertileWindows, ovulationMarkers, bbtEntries,
        cervicalMucusEntries, symptomEntries, moodEntries, aiInsights] = await Promise.all([
        this.storage.listByUser<Cycle>('cycle', this.userId),
        this.storage.listByUser<PeriodDay>('period-day', this.userId),
        this.storage.listByUser<FertileWindow>('fertile-window', this.userId),
        this.storage.listByUser<OvulationMarker>('ovulation-marker', this.userId),
        this.storage.listByUser<BBTEntry>('bbt', this.userId),
        this.storage.listByUser<CervicalMucusEntry>('cervical-mucus', this.userId),
        this.storage.listByUser<SymptomEntry>('symptom', this.userId),
        this.storage.listByUser<MoodEntry>('mood', this.userId),
        this.storage.listByUser<AIInsightCard>('ai-insight', this.userId),
      ]);
      this.state = {
        ...this.state,
        cycles, periodDays, fertileWindows, ovulationMarkers, bbtEntries,
        cervicalMucusEntries, symptomEntries, moodEntries, aiInsights,
        loaded: true, error: null,
      };
      this.emit();
    } catch (err) {
      this.state.error = err instanceof Error ? err.message : 'load failed';
      this.emit();
    }
  }

  async put<T extends StoredEntity>(entity: EntityKind, record: T): Promise<void> {
    if ((record as any).userId !== this.userId) {
      throw new Error('Ownership violation: cannot write data for another user');
    }
    await this.storage.put(entity, record);
    this.merge(entity, record as StoredEntity);
    this.emit();
  }

  async del(entity: EntityKind, id: string): Promise<void> {
    const existing = await this.storage.getByUser(entity, id, this.userId);
    if (!existing) {
      throw new Error('Ownership violation: cannot delete data for another user');
    }
    await this.storage.delByUser(entity, id, this.userId);
    this.remove(entity, id);
    this.emit();
  }

  async batchPut<T extends StoredEntity>(entity: EntityKind, records: T[]): Promise<void> {
    for (const r of records) {
      if ((r as any).userId !== this.userId) {
        throw new Error('Ownership violation: cannot write data for another user');
      }
    }
    await this.storage.batchPut(entity, records);
    for (const r of records) this.merge(entity, r);
    this.emit();
  }

  async sync(): Promise<{ pushed: number; pulled: number }> {
    const result = await this.storage.sync();
    await this.load();
    return result;
  }

  async getById<T extends StoredEntity>(entity: EntityKind, id: string): Promise<T | null> {
    return this.storage.getByUser(entity, id, this.userId);
  }

  async listByUser<T extends StoredEntity>(entity: EntityKind): Promise<T[]> {
    return this.storage.listByUser(entity, this.userId);
  }

  private merge(entity: EntityKind, record: StoredEntity) {
    const key = this.arrayKey(entity);
    const arr = (this.state as any)[key];
    const idx = arr.findIndex((r: StoredEntity) => r.id === record.id);
    if (idx > -1) arr[idx] = record; else arr.push(record);
  }

  private remove(entity: EntityKind, id: string) {
    const key = this.arrayKey(entity);
    (this.state as any)[key] = (this.state as any)[key].filter((r: StoredEntity) => r.id !== id);
  }

  private arrayKey(entity: EntityKind): keyof FertilityState {
    const map: Record<EntityKind, keyof FertilityState> = {
      'cycle': 'cycles', 'period-day': 'periodDays', 'fertile-window': 'fertileWindows',
      'ovulation-marker': 'ovulationMarkers', 'bbt': 'bbtEntries',
      'cervical-mucus': 'cervicalMucusEntries', 'symptom': 'symptomEntries',
      'mood': 'moodEntries', 'ai-insight': 'aiInsights',
    };
    return map[entity];
  }
}
