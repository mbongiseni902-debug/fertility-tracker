// Data export service (Lane B, FT-026)

import type { StorageAdapter, EntityKind } from '../state/manager';
import {
  Cycle, PeriodDay, FertileWindow, OvulationMarker,
  BBTEntry, CervicalMucusEntry, SymptomEntry, MoodEntry, AIInsightCard,
} from '../schemas/fertility';

export type ExportFormat = 'json' | 'csv';
export type ExportEntity = 'cycle' | 'period-day' | 'fertile-window' | 'ovulation-marker' | 'bbt' | 'cervical-mucus' | 'symptom' | 'mood' | 'ai-insight' | 'all';

export interface ExportOptions {
  format: ExportFormat;
  entities?: ExportEntity[];
  dateRange?: { start: string; end: string };
  includeMetadata?: boolean;
  anonymize?: boolean;
}

export interface ExportResult {
  data: string;
  filename: string;
  mimeType: string;
  recordCount: number;
  exportedAt: string;
}

export interface ExportProgress {
  stage: 'fetching' | 'processing' | 'formatting' | 'complete' | 'error';
  progress: number;
  message: string;
  error?: string;
}

const ENTITY_LABELS: Record<EntityKind, string> = {
  'cycle': 'Cycles',
  'period-day': 'Period Days',
  'fertile-window': 'Fertile Windows',
  'ovulation-marker': 'Ovulation Markers',
  'bbt': 'BBT Entries',
  'cervical-mucus': 'Cervical Mucus Entries',
  'symptom': 'Symptom Entries',
  'mood': 'Mood Entries',
  'ai-insight': 'AI Insights',
};

const ALL_ENTITIES: ExportEntity[] = [
  'cycle', 'period-day', 'fertile-window', 'ovulation-marker',
  'bbt', 'cervical-mucus', 'symptom', 'mood', 'ai-insight',
];

export class ExportService {
  private storage: StorageAdapter;
  private userId: string;
  private progressListeners: Set<(progress: ExportProgress) => void> = new Set();

  constructor(storage: StorageAdapter, userId: string) {
    this.storage = storage;
    this.userId = userId;
  }

  async exportData(options: ExportOptions): Promise<ExportResult> {
    const entities = options.entities?.length ? options.entities : ALL_ENTITIES;
    const format = options.format || 'json';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');

    this.emitProgress({ stage: 'fetching', progress: 0, message: 'Fetching data...' });

    const allData: Record<string, unknown[]> = {};
    let totalRecords = 0;

    for (let i = 0; i < entities.length; i++) {
      const entity = entities[i];
      if (entity === 'all') continue;

      this.emitProgress({
        stage: 'fetching',
        progress: Math.round((i / entities.length) * 50),
        message: `Fetching ${ENTITY_LABELS[entity as EntityKind]}...`,
      });

      const records = await this.storage.listByUser(entity as EntityKind, this.userId);
      let filtered = records;

      if (options.dateRange) {
        filtered = records.filter(r => {
          const dateField = this.getDateField(entity as EntityKind, r);
          return dateField && dateField >= options.dateRange!.start && dateField <= options.dateRange!.end;
        });
      }

      if (options.anonymize) {
        filtered = filtered.map(r => this.anonymizeRecord(entity as EntityKind, r));
      }

      allData[entity] = filtered;
      totalRecords += filtered.length;
    }

    this.emitProgress({ stage: 'processing', progress: 50, message: 'Processing data...' });

    let resultData: string;
    let mimeType: string;
    let filename: string;

    if (format === 'json') {
      const exportObj = {
        exportedAt: new Date().toISOString(),
        userId: options.anonymize ? 'anonymous' : this.userId,
        recordCount: totalRecords,
        entities: options.includeMetadata ? allData : Object.fromEntries(
          Object.entries(allData).map(([k, v]) => [k, v])
        ),
      };
      resultData = JSON.stringify(exportObj, null, 2);
      mimeType = 'application/json';
      filename = `fertility-export-${timestamp}.json`;
    } else {
      resultData = this.convertToCSV(allData);
      mimeType = 'text/csv';
      filename = `fertility-export-${timestamp}.csv`;
    }

    this.emitProgress({ stage: 'formatting', progress: 90, message: 'Formatting output...' });

    const result: ExportResult = {
      data: resultData,
      filename,
      mimeType,
      recordCount: totalRecords,
      exportedAt: new Date().toISOString(),
    };

    this.emitProgress({ stage: 'complete', progress: 100, message: 'Export complete' });

    return result;
  }

  async downloadExport(options: ExportOptions): Promise<void> {
    const result = await this.exportData(options);
    this.triggerDownload(result.data, result.filename, result.mimeType);
  }

  private convertToCSV(data: Record<string, unknown[]>): string {
    const sections: string[] = [];

    for (const [entity, records] of Object.entries(data)) {
      if (records.length === 0) continue;

      sections.push(`# ${ENTITY_LABELS[entity as EntityKind]}`);
      const headers = Object.keys(records[0] as Record<string, unknown>);
      sections.push(headers.join(','));

      for (const record of records) {
        const row = headers.map(h => {
          const value = (record as Record<string, unknown>)[h];
          if (value === null || value === undefined) return '';
          if (typeof value === 'string' && (value.includes(',') || value.includes('"') || value.includes('\n'))) {
            return `"${value.replace(/"/g, '""')}"`;
          }
          return String(value);
        });
        sections.push(row.join(','));
      }

      sections.push('');
    }

    return sections.join('\n');
  }

  private getDateField(entity: EntityKind, record: unknown): string | null {
    const r = record as Record<string, unknown>;
    const dateFields: Record<EntityKind, string[]> = {
      'cycle': ['startDate'],
      'period-day': ['date'],
      'fertile-window': ['startDate', 'endDate'],
      'ovulation-marker': ['date'],
      'bbt': ['date'],
      'cervical-mucus': ['date'],
      'symptom': ['date'],
      'mood': ['date'],
      'ai-insight': ['date'],
    };
    for (const field of dateFields[entity] || []) {
      if (r[field] && typeof r[field] === 'string') return r[field];
    }
    return null;
  }

  private anonymizeRecord(entity: EntityKind, record: unknown): Record<string, unknown> {
    const r = { ...record } as Record<string, unknown>;
    const sensitiveFields = ['userId', 'cycleId', 'id'];
    for (const field of sensitiveFields) {
      if (r[field]) {
        r[field] = this.hashValue(String(r[field]));
      }
    }
    return r;
  }

  private hashValue(value: string): string {
    let hash = 0;
    for (let i = 0; i < value.length; i++) {
      const char = value.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash;
    }
    return Math.abs(hash).toString(36);
  }

  private triggerDownload(data: string, filename: string, mimeType: string): void {
    if (typeof document === 'undefined') return;

    const blob = new Blob([data], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  onProgress(listener: (progress: ExportProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  private emitProgress(progress: ExportProgress): void {
    for (const listener of this.progressListeners) {
      listener(progress);
    }
  }
}

export function createExportService(storage: StorageAdapter, userId: string): ExportService {
  return new ExportService(storage, userId);
}