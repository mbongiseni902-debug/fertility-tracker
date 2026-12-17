// Offline queue and sync status (Lane B, FT-030)

export type SyncStatus = 'online' | 'offline' | 'syncing' | 'error';

export interface QueuedOperation {
  id: string;
  type: 'create' | 'update' | 'delete';
  entity: string;
  entityId: string;
  payload: unknown;
  timestamp: number;
  retryCount: number;
  maxRetries: number;
  status: 'pending' | 'syncing' | 'completed' | 'failed';
  error?: string;
  idempotencyKey: string;
}

export interface SyncState {
  status: SyncStatus;
  lastSyncAt: number | null;
  pendingCount: number;
  failedCount: number;
  isOnline: boolean;
}

export interface OfflineQueueConfig {
  maxRetries: number;
  retryDelayMs: number;
  maxQueueSize: number;
  persistToStorage: boolean;
  storageKey: string;
}

export const DEFAULT_OFFLINE_CONFIG: OfflineQueueConfig = {
  maxRetries: 5,
  retryDelayMs: 5000,
  maxQueueSize: 1000,
  persistToStorage: true,
  storageKey: 'fertility_offline_queue',
};

export class OfflineQueue {
  private queue: QueuedOperation[] = [];
  private config: OfflineQueueConfig;
  private syncStatus: SyncStatus = 'offline';
  private lastSyncAt: number | null = null;
  private isOnline = false;
  private listeners: Set<(state: SyncState) => void> = new Set();
  private onlineListener: (() => void) | null = null;
  private offlineListener: (() => void) | null = null;
  private syncProcessor: ((op: QueuedOperation) => Promise<void>) | null = null;
  private processing = false;

  constructor(config: Partial<OfflineQueueConfig> = {}) {
    this.config = { ...DEFAULT_OFFLINE_CONFIG, ...config };
    this.loadQueue();
    this.setupNetworkListeners();
    this.checkOnlineStatus();
  }

  private loadQueue(): void {
    if (!this.config.persistToStorage) return;
    try {
      const stored = localStorage.getItem(this.config.storageKey);
      if (stored) {
        this.queue = JSON.parse(stored);
      }
    } catch {
      // Ignore storage errors
    }
  }

  private saveQueue(): void {
    if (!this.config.persistToStorage) return;
    try {
      localStorage.setItem(this.config.storageKey, JSON.stringify(this.queue));
    } catch {
      // Ignore storage errors
    }
  }

  private setupNetworkListeners(): void {
    if (typeof window === 'undefined') return;

    this.onlineListener = () => {
      this.isOnline = true;
      this.updateSyncStatus('online');
      this.processQueue();
    };

    this.offlineListener = () => {
      this.isOnline = false;
      this.updateSyncStatus('offline');
    };

    window.addEventListener('online', this.onlineListener);
    window.addEventListener('offline', this.offlineListener);
  }

  private checkOnlineStatus(): void {
    if (typeof navigator !== 'undefined') {
      this.isOnline = navigator.onLine;
      this.updateSyncStatus(this.isOnline ? 'online' : 'offline');
    }
  }

  setSyncProcessor(processor: (op: QueuedOperation) => Promise<void>): void {
    this.syncProcessor = processor;
  }

  enqueue(
    type: QueuedOperation['type'],
    entity: string,
    entityId: string,
    payload: unknown,
    idempotencyKey?: string
  ): string {
    if (this.queue.length >= this.config.maxQueueSize) {
      throw new Error('Offline queue is full');
    }

    const operation: QueuedOperation = {
      id: crypto.randomUUID(),
      type,
      entity,
      entityId,
      payload,
      timestamp: Date.now(),
      retryCount: 0,
      maxRetries: this.config.maxRetries,
      status: 'pending',
      idempotencyKey: idempotencyKey || this.generateIdempotencyKey(),
    };

    this.queue.push(operation);
    this.saveQueue();
    this.emit();
    this.processQueue();
    return operation.id;
  }

  private generateIdempotencyKey(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  getQueue(): QueuedOperation[] {
    return [...this.queue].sort((a, b) => a.timestamp - b.timestamp);
  }

  getPendingOperations(): QueuedOperation[] {
    return this.queue.filter(op => op.status === 'pending' || op.status === 'failed');
  }

  getSyncState(): SyncState {
    return {
      status: this.syncStatus,
      lastSyncAt: this.lastSyncAt,
      pendingCount: this.queue.filter(op => op.status === 'pending').length,
      failedCount: this.queue.filter(op => op.status === 'failed').length,
      isOnline: this.isOnline,
    };
  }

  async processQueue(): Promise<void> {
    if (this.processing || !this.isOnline || !this.syncProcessor) return;

    const pending = this.getPendingOperations();
    if (pending.length === 0) {
      this.updateSyncStatus('online');
      return;
    }

    this.processing = true;
    this.updateSyncStatus('syncing');

    try {
      for (const operation of pending) {
        if (!this.isOnline) break;

        operation.status = 'syncing';
        this.emit();

        try {
          await this.syncProcessor(operation);
          operation.status = 'completed';
        } catch (error) {
          operation.retryCount++;
          operation.error = error instanceof Error ? error.message : String(error);

          if (operation.retryCount >= operation.maxRetries) {
            operation.status = 'failed';
            this.updateSyncStatus('error');
          } else {
            operation.status = 'pending';
            await this.delay(this.config.retryDelayMs * operation.retryCount);
          }
        }

        this.saveQueue();
        this.emit();
      }

      this.lastSyncAt = Date.now();
      this.updateSyncStatus(this.isOnline ? 'online' : 'offline');
    } finally {
      this.processing = false;
    }
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  retryFailed(): void {
    for (const operation of this.queue.filter(op => op.status === 'failed')) {
      operation.status = 'pending';
      operation.retryCount = 0;
      operation.error = undefined;
    }
    this.saveQueue();
    this.emit();
    this.processQueue();
  }

  clearCompleted(): number {
    const initialLength = this.queue.length;
    this.queue = this.queue.filter(op => op.status !== 'completed');
    this.saveQueue();
    this.emit();
    return initialLength - this.queue.length;
  }

  removeOperation(id: string): boolean {
    const index = this.queue.findIndex(op => op.id === id);
    if (index === -1) return false;
    this.queue.splice(index, 1);
    this.saveQueue();
    this.emit();
    return true;
  }

  private updateSyncStatus(status: SyncStatus): void {
    this.syncStatus = status;
    this.emit();
  }

  subscribe(listener: (state: SyncState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSyncState());
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const state = this.getSyncState();
    for (const listener of this.listeners) {
      listener(state);
    }
  }

  destroy(): void {
    if (this.onlineListener) {
      window.removeEventListener('online', this.onlineListener);
    }
    if (this.offlineListener) {
      window.removeEventListener('offline', this.offlineListener);
    }
    this.listeners.clear();
  }
}

export function createOfflineQueue(config?: Partial<OfflineQueueConfig>): OfflineQueue {
  return new OfflineQueue(config);
}

export interface SyncIndicatorUI {
  showStatus(status: SyncStatus, pendingCount: number): void;
  hide(): void;
}

export function createSyncIndicatorUI(): SyncIndicatorUI {
  let indicator: HTMLElement | null = null;

  return {
    showStatus: (status, pendingCount) => {
      if (typeof document === 'undefined') return;

      if (!indicator) {
        indicator = document.createElement('div');
        indicator.id = 'sync-indicator';
        indicator.setAttribute('role', 'status');
        indicator.setAttribute('aria-live', 'polite');
        indicator.style.cssText = `
          position: fixed;
          bottom: 16px;
          right: 16px;
          padding: 8px 12px;
          border-radius: 20px;
          font-size: 12px;
          font-weight: 500;
          z-index: 1000;
          display: flex;
          align-items: center;
          gap: 8px;
          transition: all 0.2s ease;
        `;
        document.body.appendChild(indicator);
      }

      const statusConfig: Record<SyncStatus, { color: string; bgColor: string; label: string; icon: string }> = {
        online: { color: '#166534', bgColor: '#dcfce7', label: 'Online', icon: '●' },
        offline: { color: '#991b1b', bgColor: '#fee2e2', label: 'Offline', icon: '○' },
        syncing: { color: '#854d0e', bgColor: '#fef3c7', label: 'Syncing...', icon: '⟳' },
        error: { color: '#991b1b', bgColor: '#fee2e2', label: 'Sync Error', icon: '⚠' },
      };

      const config = statusConfig[status];
      indicator.style.color = config.color;
      indicator.style.backgroundColor = config.bgColor;
      indicator.innerHTML = `
        <span style="animation: ${status === 'syncing' ? 'spin 1s linear infinite' : 'none'}">${config.icon}</span>
        <span>${config.label}${pendingCount > 0 ? ` (${pendingCount} pending)` : ''}</span>
      `;
    },

    hide: () => {
      if (indicator) {
        indicator.remove();
        indicator = null;
      }
    },
  };
}