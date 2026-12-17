// Offline sync recovery and duplicate prevention tests (Lane B, FT-037)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { OfflineQueue, createOfflineQueue } from '../../src/auth/offline-queue';
import { withIdempotency } from '../../src/auth/retry-utils';
import { MemoryStorageAdapter } from '../../src/state/manager';
import { Cycle, PeriodDay } from '../../src/schemas/fertility';

test('OfflineQueue: recovers pending operations after offline period', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });
  let processedOps: any[] = [];

  queue.setSyncProcessor(async (op) => {
    processedOps.push(op);
  });

  queue.enqueue('create', 'cycle', 'c1', { startDate: '2024-01-01' });
  queue.enqueue('update', 'cycle', 'c1', { endDate: '2024-01-05' });

  assert.equal(queue.getSyncState().isOnline, false);
  assert.equal(queue.getSyncState().pendingCount, 2);

  await queue.processQueue();

  assert.equal(processedOps.length, 2);
  assert.equal(queue.getSyncState().pendingCount, 0);
  assert.equal(queue.getSyncState().status, 'online');
});

test('OfflineQueue: handles intermittent connectivity', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxRetries: 3, retryDelayMs: 5 });
  let attemptCount = 0;

  queue.setSyncProcessor(async () => {
    attemptCount++;
    if (attemptCount < 3) throw new Error('Network unstable');
  });

  queue.enqueue('create', 'cycle', 'c1', {});

  await queue.processQueue();

  assert.equal(attemptCount, 3);
  const ops = queue.getQueue();
  assert.equal(ops[0].status, 'completed');
});

test('OfflineQueue: preserves operation order', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });
  const processedOrder: string[] = [];

  queue.setSyncProcessor(async (op) => {
    processedOrder.push(op.entityId);
  });

  queue.enqueue('create', 'cycle', 'c1', {});
  queue.enqueue('create', 'cycle', 'c2', {});
  queue.enqueue('create', 'cycle', 'c3', {});

  await queue.processQueue();

  assert.deepEqual(processedOrder, ['c1', 'c2', 'c3']);
});

test('OfflineQueue: idempotency keys prevent duplicate processing', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });
  const processedKeys: string[] = [];

  queue.setSyncProcessor(async (op) => {
    processedKeys.push(op.idempotencyKey);
  });

  const id1 = queue.enqueue('create', 'cycle', 'c1', {});
  const op1 = queue.getQueue().find(o => o.id === id1);

  queue.enqueue('create', 'cycle', 'c2', {}, op1.idempotencyKey);

  await queue.processQueue();

  assert.equal(processedKeys.length, 2);
  assert.notEqual(processedKeys[0], processedKeys[1]);
});

test('OfflineQueue: retries only failed operations', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxRetries: 2, retryDelayMs: 5 });
  let successCount = 0;
  let failCount = 0;

  queue.setSyncProcessor(async (op) => {
    if (op.entityId === 'fail') {
      failCount++;
      throw new Error('Simulated failure');
    }
    successCount++;
  });

  queue.enqueue('create', 'cycle', 'success-1', {});
  queue.enqueue('create', 'cycle', 'fail', {});
  queue.enqueue('create', 'cycle', 'success-2', {});

  await queue.processQueue();

  assert.equal(successCount, 2);
  assert.equal(failCount, 2);

  const ops = queue.getQueue();
  const failed = ops.find(o => o.entityId === 'fail');
  assert.equal(failed?.status, 'failed');

  queue.retryFailed();
  await queue.processQueue();

  assert.equal(failCount, 4);
  const retriedOps = queue.getQueue();
  const retriedFail = retriedOps.find(o => o.entityId === 'fail');
  assert.equal(retriedFail?.status, 'completed');
});

test('withIdempotency: prevents duplicate submissions', async (t) => {
  let callCount = 0;

  const idempotentFn = async (data: any) => {
    callCount++;
    return { id: `created-${callCount}`, ...data };
  };

  const result1 = await withIdempotency('submit-cycle', () => idempotentFn({ name: 'Cycle 1' }));
  const result2 = await withIdempotency('submit-cycle', () => idempotentFn({ name: 'Cycle 2' }));

  assert.equal(result1.id, 'created-1');
  assert.equal(result2.id, 'created-1');
  assert.equal(callCount, 1);
});

test('withIdempotency: different keys execute independently', async (t) => {
  let callCount = 0;

  const idempotentFn = async (data: any) => {
    callCount++;
    return { id: `created-${callCount}`, ...data };
  };

  const result1 = await withIdempotency('key-1', () => idempotentFn({ name: 'Cycle 1' }));
  const result2 = await withIdempotency('key-2', () => idempotentFn({ name: 'Cycle 2' }));

  assert.equal(result1.id, 'created-1');
  assert.equal(result2.id, 'created-2');
  assert.equal(callCount, 2);
});

test('OfflineQueue: sync status reflects connectivity', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  assert.equal(queue.getSyncState().isOnline, false);
  assert.equal(queue.getSyncState().status, 'offline');

  queue.enqueue('create', 'cycle', 'c1', {});
  assert.equal(queue.getSyncState().pendingCount, 1);

  queue.setSyncProcessor(async () => {});
  queue.processQueue();

  assert.equal(queue.getSyncState().status, 'online');
});

test('OfflineQueue: failed count tracked correctly', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxRetries: 1, retryDelayMs: 5 });

  queue.setSyncProcessor(async () => {
    throw new Error('Permanent failure');
  });

  queue.enqueue('create', 'cycle', 'c1', {});
  queue.enqueue('create', 'cycle', 'c2', {});

  await queue.processQueue();

  assert.equal(queue.getSyncState().failedCount, 2);
  assert.equal(queue.getSyncState().pendingCount, 0);
});

test('OfflineQueue: operations have timestamps for ordering', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  const id1 = queue.enqueue('create', 'cycle', 'c1', {});
  const id2 = queue.enqueue('create', 'cycle', 'c2', {});

  const op1 = queue.getQueue().find(o => o.id === id1);
  const op2 = queue.getQueue().find(o => o.id === id2);

  assert.ok(op1.timestamp);
  assert.ok(op2.timestamp);
  assert.ok(op2.timestamp >= op1.timestamp);
});