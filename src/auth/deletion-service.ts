// Account and data deletion service (Lane B, FT-027)

import type { StorageAdapter, EntityKind } from '../state/manager';
import type { AuthService } from './auth';

export interface DeletionOptions {
  deleteAuthData: boolean;
  deleteFertilityData: boolean;
  confirmDeletion: boolean;
  reason?: string;
}

export interface DeletionResult {
  success: boolean;
  deletedCounts: Record<string, number>;
  errors: string[];
  completedAt: string;
}

export interface DeletionProgress {
  stage: 'validating' | 'deleting-auth' | 'deleting-fertility' | 'complete' | 'error';
  progress: number;
  message: string;
  error?: string;
}

const FERTILITY_ENTITIES: EntityKind[] = [
  'cycle', 'period-day', 'fertile-window', 'ovulation-marker',
  'bbt', 'cervical-mucus', 'symptom', 'mood', 'ai-insight',
];

export class DeletionService {
  private authService: AuthService;
  private fertilityStorage: StorageAdapter;
  private userId: string;
  private progressListeners: Set<(progress: DeletionProgress) => void> = new Set();

  constructor(authService: AuthService, fertilityStorage: StorageAdapter, userId: string) {
    this.authService = authService;
    this.fertilityStorage = fertilityStorage;
    this.userId = userId;
  }

  async deleteAccount(options: DeletionOptions): Promise<DeletionResult> {
    if (!options.confirmDeletion) {
      throw new Error('Deletion must be confirmed');
    }

    const deletedCounts: Record<string, number> = {};
    const errors: string[] = [];

    this.emitProgress({ stage: 'validating', progress: 0, message: 'Validating deletion request...' });

    try {
      if (options.deleteAuthData) {
        this.emitProgress({ stage: 'deleting-auth', progress: 20, message: 'Deleting authentication data...' });
        const authCounts = await this.deleteAuthData();
        Object.assign(deletedCounts, authCounts);
      }

      if (options.deleteFertilityData) {
        this.emitProgress({ stage: 'deleting-fertility', progress: 50, message: 'Deleting fertility data...' });
        const fertilityCounts = await this.deleteFertilityData();
        Object.assign(deletedCounts, fertilityCounts);
      }

      this.emitProgress({ stage: 'complete', progress: 100, message: 'Account deletion complete' });

      return {
        success: true,
        deletedCounts,
        errors,
        completedAt: new Date().toISOString(),
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      errors.push(errorMsg);
      this.emitProgress({ stage: 'error', progress: 0, message: 'Deletion failed', error: errorMsg });
      return {
        success: false,
        deletedCounts,
        errors,
        completedAt: new Date().toISOString(),
      };
    }
  }

  private async deleteAuthData(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};

    await this.authService.logoutAll(this.userId);
    counts.sessions = 1;

    await this.authService.deleteAccount(this.userId);
    counts.user = 1;

    return counts;
  }

  private async deleteFertilityData(): Promise<Record<string, number>> {
    const counts: Record<string, number> = {};

    for (const entity of FERTILITY_ENTITIES) {
      this.emitProgress({
        stage: 'deleting-fertility',
        progress: 50 + Math.round((FERTILITY_ENTITIES.indexOf(entity) / FERTILITY_ENTITIES.length) * 40),
        message: `Deleting ${entity}...`,
      });

      const records = await this.fertilityStorage.listByUser(entity, this.userId);
      for (const record of records) {
        await this.fertilityStorage.delByUser(entity, record.id, this.userId);
      }
      counts[entity] = records.length;
    }

    return counts;
  }

  async exportBeforeDeletion(): Promise<string> {
    const data: Record<string, unknown[]> = {};

    for (const entity of FERTILITY_ENTITIES) {
      const records = await this.fertilityStorage.listByUser(entity, this.userId);
      data[entity] = records;
    }

    const exportObj = {
      exportedAt: new Date().toISOString(),
      userId: this.userId,
      reason: 'Pre-deletion backup',
      entities: data,
    };

    return JSON.stringify(exportObj, null, 2);
  }

  onProgress(listener: (progress: DeletionProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  private emitProgress(progress: DeletionProgress): void {
    for (const listener of this.progressListeners) {
      listener(progress);
    }
  }
}

export function createDeletionService(
  authService: AuthService,
  fertilityStorage: StorageAdapter,
  userId: string
): DeletionService {
  return new DeletionService(authService, fertilityStorage, userId);
}