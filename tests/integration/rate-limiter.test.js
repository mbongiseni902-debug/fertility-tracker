// Rate limiter tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RateLimiter, MemoryRateLimiterStore, AbuseProtection, createRateLimiter, createAbuseProtection } from '../../src/auth/rate-limiter';

test('RateLimiter: allows requests within limit', async (t) => {
  const store = new MemoryRateLimiterStore();
  const limiter = createRateLimiter(store, { maxRequests: 5, windowMs: 60000 });

  for (let i = 0; i < 5; i++) {
    const result = await limiter.check('user-1');
    assert.equal(result.limited, false);
    assert.equal(result.remaining, 5 - i - 1);
  }
});

test('RateLimiter: blocks requests over limit', async (t) => {
  const store = new MemoryRateLimiterStore();
  const limiter = createRateLimiter(store, { maxRequests: 2, windowMs: 60000 });

  await limiter.check('user-1');
  await limiter.check('user-1');

  const result = await limiter.check('user-1');
  assert.equal(result.limited, true);
  assert.equal(result.remaining, 0);
});

test('RateLimiter: separate keys tracked independently', async (t) => {
  const store = new MemoryRateLimiterStore();
  const limiter = createRateLimiter(store, { maxRequests: 1, windowMs: 60000 });

  await limiter.check('user-1');
  const result = await limiter.check('user-2');

  assert.equal(result.limited, false);
});

test('RateLimiter: resets key', async (t) => {
  const store = new MemoryRateLimiterStore();
  const limiter = createRateLimiter(store, { maxRequests: 1, windowMs: 60000 });

  await limiter.check('user-1');
  await limiter.reset('user-1');

  const result = await limiter.check('user-1');
  assert.equal(result.limited, false);
  assert.equal(result.count, 1);
});

test('RateLimiter: window expiry resets count', async (t) => {
  const store = new MemoryRateLimiterStore();
  const limiter = createRateLimiter(store, { maxRequests: 1, windowMs: 10 });

  await limiter.check('user-1');
  assert.equal((await limiter.check('user-1')).limited, true);

  await new Promise(r => setTimeout(r, 20));

  assert.equal((await limiter.check('user-1')).limited, false);
});

test('AbuseProtection: tracks failed logins per IP', (t) => {
  const protection = createAbuseProtection({ maxFailedLoginsPerIp: 3 });

  protection.recordFailedLogin('user-1', '192.168.1.1');
  protection.recordFailedLogin('user-1', '192.168.1.1');
  protection.recordFailedLogin('user-1', '192.168.1.1');

  const blocked = protection.isBlocked('192.168.1.1');
  assert.equal(blocked.blocked, true);
  assert.ok(blocked.retryAfter);
});

test('AbuseProtection: tracks failed logins per user', (t) => {
  const protection = createAbuseProtection({ maxFailedLoginsPerUser: 2 });

  protection.recordFailedLogin('user-1', '192.168.1.1', 'user-1');
  protection.recordFailedLogin('user-1', '192.168.1.1', 'user-1');

  const blocked = protection.isBlocked(undefined, 'user-1');
  assert.equal(blocked.blocked, true);
});

test('AbuseProtection: successful login clears failed attempts', (t) => {
  const protection = createAbuseProtection({ maxFailedLoginsPerIp: 2 });

  protection.recordFailedLogin('user-1', '192.168.1.1');
  protection.recordSuccessfulLogin('user-1', '192.168.1.1');

  const blocked = protection.isBlocked('192.168.1.1');
  assert.equal(blocked.blocked, false);
});

test('AbuseProtection: unblocks IP', (t) => {
  const protection = createAbuseProtection({ maxFailedLoginsPerIp: 1, blockDurationMs: 60000 });

  protection.recordFailedLogin('user-1', '192.168.1.1');
  assert.equal(protection.isBlocked('192.168.1.1').blocked, true);

  protection.unblockIp('192.168.1.1');
  assert.equal(protection.isBlocked('192.168.1.1').blocked, false);
});

test('AbuseProtection: gets stats', (t) => {
  const protection = createAbuseProtection();

  protection.recordFailedLogin('user-1', '192.168.1.1');
  protection.recordFailedLogin('user-2', '192.168.1.2');

  const stats = protection.getStats();
  assert.equal(stats.failedAttempts, 2);
});

test('AbuseProtection: cleans up old records', (t) => {
  const protection = createAbuseProtection({ lockoutDurationMs: 10 });

  protection.recordFailedLogin('user-1', '192.168.1.1');
  assert.equal(protection.getStats().failedAttempts, 1);

  // Wait for expiry
  setTimeout(() => {
    protection.cleanup();
    assert.equal(protection.getStats().failedAttempts, 0);
  }, 20);
});