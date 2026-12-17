// Retry utils tests (Lane B, FT-036)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withRetry, withIdempotency, RetryableRequest, BackgroundSyncQueue, DEFAULT_RETRY_CONFIG } from '../../src/auth/retry-utils';

test('withRetry: succeeds on first attempt', async (t) => {
  let attempts = 0;
  const result = await withRetry(async () => {
    attempts++;
    return 'success';
  });

  assert.equal(result, 'success');
  assert.equal(attempts, 1);
});

test('withRetry: retries on failure', async (t) => {
  let attempts = 0;
  const result = await withRetry(
    async () => {
      attempts++;
      if (attempts < 3) throw new Error('NETWORK_ERROR');
      return 'success';
    },
    { maxRetries: 3, baseDelayMs: 1, retryableErrors: ['NETWORK_ERROR'] }
  );

  assert.equal(result, 'success');
  assert.equal(attempts, 3);
});

test('withRetry: fails after max retries', async (t) => {
  let attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw new Error('NETWORK_ERROR');
      },
      { maxRetries: 2, baseDelayMs: 1, retryableErrors: ['NETWORK_ERROR'] }
    ),
    (err) => err.message === 'NETWORK_ERROR'
  );
  assert.equal(attempts, 3);
});

test('withRetry: does not retry non-retryable errors', async (t) => {
  let attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw new Error('VALIDATION_ERROR');
      },
      { maxRetries: 3, baseDelayMs: 1, retryableErrors: ['NETWORK_ERROR'] }
    ),
    (err) => err.message === 'VALIDATION_ERROR'
  );
  assert.equal(attempts, 1);
});

test('withRetry: calls onRetry callback', async (t) => {
  const retries: number[] = [];
  await withRetry(
    async () => {
      throw new Error('NETWORK_ERROR');
    },
    { maxRetries: 2, baseDelayMs: 1, retryableErrors: ['NETWORK_ERROR'] },
    (attempt) => retries.push(attempt)
  );

  assert.deepEqual(retries, [1, 2]);
});

test('withIdempotency: returns cached result', async (t) => {
  let calls = 0;
  const fn = async () => {
    calls++;
    return `result-${calls}`;
  };

  const result1 = await withIdempotency('key-1', fn);
  const result2 = await withIdempotency('key-1', fn);

  assert.equal(result1, 'result-1');
  assert.equal(result2, 'result-1');
  assert.equal(calls, 1);
});

test('withIdempotency: generates key if not provided', async (t) => {
  let calls = 0;
  const fn = async () => {
    calls++;
    return calls;
  };

  const result1 = await withIdempotency(undefined, fn);
  const result2 = await withIdempotency(undefined, fn);

  assert.notEqual(result1, result2);
  assert.equal(calls, 2);
});

test('RetryableRequest: executes with retry', async (t) => {
  const request = new RetryableRequest({ maxRetries: 2, baseDelayMs: 1, retryableErrors: ['NETWORK_ERROR'] });
  let attempts = 0;

  const result = await request.execute(async () => {
    attempts++;
    if (attempts < 2) throw new Error('NETWORK_ERROR');
    return 'success';
  });

  assert.equal(result, 'success');
  assert.equal(attempts, 2);
});

test('RetryableRequest: aborts on signal', async (t) => {
  const request = new RetryableRequest({ maxRetries: 3, baseDelayMs: 100 });
  const controller = new AbortController();

  setTimeout(() => controller.abort(), 50);

  await assert.rejects(
    request.execute(async (signal) => {
      await new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('Aborted')));
      });
    }, { signal: controller.signal }),
    (err) => err.message === 'Aborted'
  );
});

test('BackgroundSyncQueue: enqueues and processes jobs', async (t) => {
  const queue = new BackgroundSyncQueue(1);
  let processed = 0;

  queue.registerProcessor('test-job', async () => {
    processed++;
  });

  queue.enqueue({
    name: 'test-job',
    payload: { data: 'test' },
    priority: 'normal',
    maxRetries: 3,
    scheduledAt: Date.now(),
  });

  await new Promise(r => setTimeout(r, 100));

  assert.equal(processed, 1);

  const jobs = queue.getJobs();
  assert.equal(jobs[0].status, 'completed');
});

test('BackgroundSyncQueue: retries failed jobs', async (t) => {
  const queue = new BackgroundSyncQueue(1);
  let attempts = 0;

  queue.registerProcessor('flaky-job', async () => {
    attempts++;
    if (attempts < 2) throw new Error('Temporary failure');
  });

  queue.enqueue({
    name: 'flaky-job',
    payload: {},
    priority: 'normal',
    maxRetries: 3,
    scheduledAt: Date.now(),
  });

  await new Promise(r => setTimeout(r, 200));

  assert.equal(attempts, 2);

  const jobs = queue.getJobs();
  assert.equal(jobs[0].status, 'completed');
});

test('BackgroundSyncQueue: respects priority', async (t) => {
  const queue = new BackgroundSyncQueue(1);
  const order: string[] = [];

  queue.registerProcessor('low', async () => order.push('low'));
  queue.registerProcessor('high', async () => order.push('high'));

  queue.enqueue({ name: 'low', payload: {}, priority: 'low', maxRetries: 1, scheduledAt: Date.now() });
  queue.enqueue({ name: 'high', payload: {}, priority: 'high', maxRetries: 1, scheduledAt: Date.now() });

  await new Promise(r => setTimeout(r, 100));

  assert.equal(order[0], 'high');
});

test('BackgroundSyncQueue: cancels pending jobs', (t) => {
  const queue = new BackgroundSyncQueue(1);

  const id = queue.enqueue({
    name: 'test-job',
    payload: {},
    priority: 'normal',
    maxRetries: 1,
    scheduledAt: Date.now() + 1000,
  });

  const cancelled = queue.cancelJob(id);
  assert.equal(cancelled, true);

  const job = queue.getJob(id);
  assert.equal(job.status, 'cancelled');
});

test('BackgroundSyncQueue: subscribes to changes', (t) => {
  const queue = new BackgroundSyncQueue(1);
  let eventCount = 0;

  const unsubscribe = queue.subscribe(() => eventCount++);

  queue.enqueue({ name: 'job1', payload: {}, priority: 'normal', maxRetries: 1, scheduledAt: Date.now() });
  assert.equal(eventCount, 1);

  queue.enqueue({ name: 'job2', payload: {}, priority: 'normal', maxRetries: 1, scheduledAt: Date.now() });
  assert.equal(eventCount, 2);

  unsubscribe();
  queue.enqueue({ name: 'job3', payload: {}, priority: 'normal', maxRetries: 1, scheduledAt: Date.now() });
  assert.equal(eventCount, 2);
});