// Offline queue tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { OfflineQueue, createOfflineQueue, DEFAULT_OFFLINE_CONFIG } from '../../src/auth/offline-queue';

test('OfflineQueue: enqueues operations', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  const id = queue.enqueue('create', 'cycle', 'cycle-1', { startDate: '2024-01-01' });

  assert.ok(id);
  const ops = queue.getQueue();
  assert.equal(ops.length, 1);
  assert.equal(ops[0].type, 'create');
  assert.equal(ops[0].entity, 'cycle');
  assert.equal(ops[0].entityId, 'cycle-1');
  assert.equal(ops[0].status, 'pending');
});

test('OfflineQueue: tracks pending count', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  queue.enqueue('create', 'cycle', 'c1', {});
  queue.enqueue('update', 'cycle', 'c1', {});

  const state = queue.getSyncState();
  assert.equal(state.pendingCount, 2);
  assert.equal(state.failedCount, 0);
});

test('OfflineQueue: processes queue with sync processor', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });
  let processed = 0;

  queue.setSyncProcessor(async (op) => {
    processed++;
  });

  queue.enqueue('create', 'cycle', 'c1', {});
  queue.enqueue('update', 'cycle', 'c1', {});

  await queue.processQueue();

  assert.equal(processed, 2);

  const state = queue.getSyncState();
  assert.equal(state.pendingCount, 0);
});

test('OfflineQueue: retries failed operations', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxRetries: 2, retryDelayMs: 10 });
  let attempts = 0;

  queue.setSyncProcessor(async () => {
    attempts++;
    if (attempts < 2) throw new Error('Network error');
  });

  queue.enqueue('create', 'cycle', 'c1', {});

  await queue.processQueue();

  assert.equal(attempts, 2);

  const ops = queue.getQueue();
  assert.equal(ops[0].status, 'completed');
});

test('OfflineQueue: marks operations as failed after max retries', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxRetries: 2, retryDelayMs: 10 });

  queue.setSyncProcessor(async () => {
    throw new Error('Permanent error');
  });

  queue.enqueue('create', 'cycle', 'c1', {});

  await queue.processQueue();

  const ops = queue.getQueue();
  assert.equal(ops[0].status, 'failed');
  assert.equal(ops[0].retryCount, 2);
});

test('OfflineQueue: retryFailed resets failed operations', async (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxRetries: 1, retryDelayMs: 10 });

  queue.setSyncProcessor(async () => {
    throw new Error('Error');
  });

  queue.enqueue('create', 'cycle', 'c1', {});
  await queue.processQueue();

  assert.equal(queue.getSyncState().failedCount, 1);

  queue.retryFailed();
  assert.equal(queue.getSyncState().pendingCount, 1);
  assert.equal(queue.getSyncState().failedCount, 0);
});

test('OfflineQueue: clearCompleted removes completed operations', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  queue.enqueue('create', 'cycle', 'c1', {});
  queue.enqueue('update', 'cycle', 'c1', {});

  queue.clearCompleted();
  assert.equal(queue.getQueue().length, 2);

  const completedOps = queue.getQueue().filter(op => op.status === 'completed');
  assert.equal(completedOps.length, 0);
});

test('OfflineQueue: removeOperation removes specific operation', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  const id1 = queue.enqueue('create', 'cycle', 'c1', {});
  const id2 = queue.enqueue('update', 'cycle', 'c1', {});

  const removed = queue.removeOperation(id1);
  assert.equal(removed, true);
  assert.equal(queue.getQueue().length, 1);
  assert.equal(queue.getQueue()[0].id, id2);

  const notRemoved = queue.removeOperation('non-existent');
  assert.equal(notRemoved, false);
});

test('OfflineQueue: subscribes to sync state changes', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });
  const states: string[] = [];

  queue.subscribe((state) => {
    states.push(state.status);
  });

  queue.enqueue('create', 'cycle', 'c1', {});

  assert.ok(states.includes('offline'));
});

test('OfflineQueue: enforces max queue size', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false, maxQueueSize: 2 });

  queue.enqueue('create', 'cycle', 'c1', {});
  queue.enqueue('create', 'cycle', 'c2', {});

  assert.throws(
    () => queue.enqueue('create', 'cycle', 'c3', {}),
    (err) => err.message === 'Offline queue is full'
  );
});

test('OfflineQueue: generates idempotency keys', (t) => {
  const queue = createOfflineQueue({ persistToStorage: false });

  const id1 = queue.enqueue('create', 'cycle', 'c1', {});
  const id2 = queue.enqueue('create', 'cycle', 'c2', {});

  const op1 = queue.getQueue().find(o => o.id === id1);
  const op2 = queue.getQueue().find(o => o.id === id2);

  assert.ok(op1.idempotencyKey);
  assert.ok(op2.idempotencyKey);
  assert.notEqual(op1.idempotencyKey, op2.idempotencyKey);
});