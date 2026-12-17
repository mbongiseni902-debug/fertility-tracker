// Export service tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ExportService, createExportService } from '../../src/auth/export-service';
import { MemoryStorageAdapter } from '../../src/state/manager';
import {
  Cycle, PeriodDay, SymptomEntry, AIInsightCard
} from '../../src/schemas/fertility';

test('ExportService: exports all entities as JSON', async (t) => {
  const storage = new MemoryStorageAdapter();
  const userId = 'user-123';
  const service = createExportService(storage, userId);

  const cycle: Cycle = {
    id: 'cycle-1',
    userId,
    startDate: '2024-01-01',
    endDate: '2024-01-05',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  };
  const period: PeriodDay = {
    id: 'period-1',
    cycleId: 'cycle-1',
    date: '2024-01-01',
    flowIntensity: 'medium',
    spotting: false,
    cramps: true,
    createdAt: '2024-01-01T00:00:00Z',
  };
  const symptom: SymptomEntry = {
    id: 'symptom-1',
    cycleId: 'cycle-1',
    date: '2024-01-02',
    symptom: 'cramps',
    severity: 'moderate',
    createdAt: '2024-01-02T00:00:00Z',
  };
  const insight: AIInsightCard = {
    id: 'insight-1',
    userId,
    date: '2024-01-01',
    title: 'Test Insight',
    body: 'Insight body',
    type: 'pattern',
    confidence: 'high',
    dismissed: false,
    createdAt: '2024-01-01T00:00:00Z',
  };

  await storage.put('cycle', cycle);
  await storage.put('period-day', period);
  await storage.put('symptom', symptom);
  await storage.put('ai-insight', insight);

  const result = await service.exportData({ format: 'json' });

  assert.equal(result.mimeType, 'application/json');
  assert.ok(result.filename.endsWith('.json'));
  assert.equal(result.recordCount, 4);

  const data = JSON.parse(result.data);
  assert.equal(data.recordCount, 4);
  assert.equal(data.entities.cycle.length, 1);
  assert.equal(data.entities['period-day'].length, 1);
  assert.equal(data.entities.symptom.length, 1);
  assert.equal(data.entities['ai-insight'].length, 1);
});

test('ExportService: exports as CSV', async (t) => {
  const storage = new MemoryStorageAdapter();
  const userId = 'user-123';
  const service = createExportService(storage, userId);

  const cycle: Cycle = {
    id: 'cycle-1',
    userId,
    startDate: '2024-01-01',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-01T00:00:00Z',
  };
  await storage.put('cycle', cycle);

  const result = await service.exportData({ format: 'csv' });

  assert.equal(result.mimeType, 'text/csv');
  assert.ok(result.filename.endsWith('.csv'));
  assert.ok(result.data.includes('Cycles'));
  assert.ok(result.data.includes('cycle-1'));
});

test('ExportService: filters by entity types', async (t) => {
  const storage = new MemoryStorageAdapter();
  const userId = 'user-123';
  const service = createExportService(storage, userId);

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  const period: PeriodDay = { id: 'p1', cycleId: 'c1', date: '2024-01-01', flowIntensity: 'light', spotting: false, cramps: false, createdAt: '2024-01-01T00:00:00Z' };

  await storage.put('cycle', cycle);
  await storage.put('period-day', period);

  const result = await service.exportData({ format: 'json', entities: ['cycle'] });

  const data = JSON.parse(result.data);
  assert.ok(data.entities.cycle);
  assert.equal(data.entities['period-day'], undefined);
});

test('ExportService: filters by date range', async (t) => {
  const storage = new MemoryStorageAdapter();
  const userId = 'user-123';
  const service = createExportService(storage, userId);

  const cycle1: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  const cycle2: Cycle = { id: 'c2', userId, startDate: '2024-02-01', createdAt: '2024-02-01T00:00:00Z', updatedAt: '2024-02-01T00:00:00Z' };

  await storage.put('cycle', cycle1);
  await storage.put('cycle', cycle2);

  const result = await service.exportData({
    format: 'json',
    dateRange: { start: '2024-01-15', end: '2024-01-31' },
  });

  const data = JSON.parse(result.data);
  assert.equal(data.entities.cycle.length, 0);
});

test('ExportService: anonymizes data when requested', async (t) => {
  const storage = new MemoryStorageAdapter();
  const userId = 'user-123';
  const service = createExportService(storage, userId);

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  await storage.put('cycle', cycle);

  const result = await service.exportData({ format: 'json', anonymize: true });
  const data = JSON.parse(result.data);

  assert.equal(data.userId, 'anonymous');
  assert.notEqual(data.entities.cycle[0].userId, 'user-123');
  assert.notEqual(data.entities.cycle[0].id, 'c1');
});

test('ExportService: progress events fire', async (t) => {
  const storage = new MemoryStorageAdapter();
  const userId = 'user-123';
  const service = createExportService(storage, userId);

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  await storage.put('cycle', cycle);

  const progressEvents: string[] = [];
  service.onProgress((p) => progressEvents.push(p.stage));

  await service.exportData({ format: 'json' });

  assert.ok(progressEvents.includes('fetching'));
  assert.ok(progressEvents.includes('processing'));
  assert.ok(progressEvents.includes('formatting'));
  assert.ok(progressEvents.includes('complete'));
});