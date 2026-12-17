// Deletion service tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DeletionService, createDeletionService } from '../../src/auth/deletion-service';
import { AuthService, MemoryAuthStorageAdapter, DEFAULT_AUTH_CONFIG } from '../../src/auth/auth';
import { MemoryStorageAdapter } from '../../src/state/manager';
import { Cycle, PeriodDay } from '../../src/schemas/fertility';

test('DeletionService: deletes auth and fertility data', async (t) => {
  const authStorage = new MemoryAuthStorageAdapter();
  const fertilityStorage = new MemoryStorageAdapter();
  const auth = new AuthService(authStorage, DEFAULT_AUTH_CONFIG);
  const userId = 'user-123';

  await auth.register('test@example.com', 'ValidPass123!');

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  const period: PeriodDay = { id: 'p1', cycleId: 'c1', date: '2024-01-01', flowIntensity: 'light', spotting: false, cramps: false, createdAt: '2024-01-01T00:00:00Z' };
  await fertilityStorage.put('cycle', cycle);
  await fertilityStorage.put('period-day', period);

  const service = createDeletionService(auth, fertilityStorage, userId);
  const result = await service.deleteAccount({
    deleteAuthData: true,
    deleteFertilityData: true,
    confirmDeletion: true,
  });

  assert.equal(result.success, true);
  assert.ok(result.deletedCounts.user);
  assert.ok(result.deletedCounts.sessions);
  assert.ok(result.deletedCounts.cycle);
  assert.ok(result.deletedCounts['period-day']);
});

test('DeletionService: requires confirmation', async (t) => {
  const authStorage = new MemoryAuthStorageAdapter();
  const fertilityStorage = new MemoryStorageAdapter();
  const auth = new AuthService(authStorage, DEFAULT_AUTH_CONFIG);
  const userId = 'user-123';

  const service = createDeletionService(auth, fertilityStorage, userId);

  await assert.rejects(
    service.deleteAccount({
      deleteAuthData: true,
      deleteFertilityData: true,
      confirmDeletion: false,
    }),
    (err) => err.message === 'Deletion must be confirmed'
  );
});

test('DeletionService: can delete only auth data', async (t) => {
  const authStorage = new MemoryAuthStorageAdapter();
  const fertilityStorage = new MemoryStorageAdapter();
  const auth = new AuthService(authStorage, DEFAULT_AUTH_CONFIG);
  const userId = 'user-123';

  await auth.register('test@example.com', 'ValidPass123!');

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  await fertilityStorage.put('cycle', cycle);

  const service = createDeletionService(auth, fertilityStorage, userId);
  const result = await service.deleteAccount({
    deleteAuthData: true,
    deleteFertilityData: false,
    confirmDeletion: true,
  });

  assert.equal(result.success, true);
  assert.ok(result.deletedCounts.user);
  assert.equal(result.deletedCounts.cycle, undefined);

  const remaining = await fertilityStorage.listByUser('cycle', userId);
  assert.equal(remaining.length, 1);
});

test('DeletionService: can delete only fertility data', async (t) => {
  const authStorage = new MemoryAuthStorageAdapter();
  const fertilityStorage = new MemoryStorageAdapter();
  const auth = new AuthService(authStorage, DEFAULT_AUTH_CONFIG);
  const userId = 'user-123';

  await auth.register('test@example.com', 'ValidPass123!');

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  await fertilityStorage.put('cycle', cycle);

  const service = createDeletionService(auth, fertilityStorage, userId);
  const result = await service.deleteAccount({
    deleteAuthData: false,
    deleteFertilityData: true,
    confirmDeletion: true,
  });

  assert.equal(result.success, true);
  assert.equal(result.deletedCounts.user, undefined);
  assert.ok(result.deletedCounts.cycle);

  const user = await authStorage.get('auth-user', userId);
  assert.ok(user);
});

test('DeletionService: exportBeforeDeletion includes all data', async (t) => {
  const authStorage = new MemoryAuthStorageAdapter();
  const fertilityStorage = new MemoryStorageAdapter();
  const auth = new AuthService(authStorage, DEFAULT_AUTH_CONFIG);
  const userId = 'user-123';

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  const period: PeriodDay = { id: 'p1', cycleId: 'c1', date: '2024-01-01', flowIntensity: 'light', spotting: false, cramps: false, createdAt: '2024-01-01T00:00:00Z' };
  await fertilityStorage.put('cycle', cycle);
  await fertilityStorage.put('period-day', period);

  const service = createDeletionService(auth, fertilityStorage, userId);
  const exportJson = await service.exportBeforeDeletion();
  const data = JSON.parse(exportJson);

  assert.equal(data.userId, userId);
  assert.equal(data.reason, 'Pre-deletion backup');
  assert.ok(data.entities.cycle);
  assert.ok(data.entities['period-day']);
});

test('DeletionService: progress events fire', async (t) => {
  const authStorage = new MemoryAuthStorageAdapter();
  const fertilityStorage = new MemoryStorageAdapter();
  const auth = new AuthService(authStorage, DEFAULT_AUTH_CONFIG);
  const userId = 'user-123';

  await auth.register('test@example.com', 'ValidPass123!');

  const cycle: Cycle = { id: 'c1', userId, startDate: '2024-01-01', createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z' };
  await fertilityStorage.put('cycle', cycle);

  const service = createDeletionService(auth, fertilityStorage, userId);
  const progressEvents: string[] = [];
  service.onProgress((p) => progressEvents.push(p.stage));

  await service.deleteAccount({
    deleteAuthData: true,
    deleteFertilityData: true,
    confirmDeletion: true,
  });

  assert.ok(progressEvents.includes('validating'));
  assert.ok(progressEvents.includes('deleting-auth'));
  assert.ok(progressEvents.includes('deleting-fertility'));
  assert.ok(progressEvents.includes('complete'));
});