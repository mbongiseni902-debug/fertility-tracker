// Route guards and ownership tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { RouteGuard, createRouteGuard } from '../../src/auth/route-guards';
import { AuthService, MemoryAuthStorageAdapter } from '../../src/auth/auth';
import { MemoryStorageAdapter } from '../../src/state/manager';
import { DEFAULT_AUTH_CONFIG } from '../../src/auth/auth';

test('RouteGuard: allows public routes', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), DEFAULT_AUTH_CONFIG);
  const guard = createRouteGuard(auth);

  const result = await guard.validateRoute('#login');
  assert.equal(result.allowed, true);
  assert.equal(result.redirectTo, undefined);
});

test('RouteGuard: blocks protected routes without session', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), DEFAULT_AUTH_CONFIG);
  const guard = createRouteGuard(auth);

  const result = await guard.validateRoute('#dashboard');
  assert.equal(result.allowed, false);
  assert.equal(result.redirectTo, '#login');
});

test('RouteGuard: allows protected routes with valid session', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), DEFAULT_AUTH_CONFIG);
  const guard = createRouteGuard(auth);

  const { session } = await auth.register('test@example.com', 'ValidPass123!');
  guard.setTokens(session.token, session.refreshToken);

  const result = await guard.validateRoute('#dashboard');
  assert.equal(result.allowed, true);
  assert.ok(result.user);
  assert.equal(result.user.email, 'test@example.com');
});

test('RouteGuard: clears tokens on invalid session', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), DEFAULT_AUTH_CONFIG);
  const guard = createRouteGuard(auth);

  guard.setTokens('invalid-token', 'invalid-refresh');
  const result = await guard.validateRoute('#dashboard');

  assert.equal(result.allowed, false);
  const tokens = guard.getStoredTokens();
  assert.equal(tokens.sessionToken, null);
  assert.equal(tokens.refreshToken, null);
});

test('RouteGuard: session persists across validations', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), DEFAULT_AUTH_CONFIG);
  const guard = createRouteGuard(auth);

  const { session } = await auth.register('test@example.com', 'ValidPass123!');
  guard.setTokens(session.token, session.refreshToken);

  const result1 = await guard.validateRoute('#dashboard');
  const result2 = await guard.validateRoute('#calendar');

  assert.equal(result1.allowed, true);
  assert.equal(result2.allowed, true);
  assert.equal(result1.user.id, result2.user.id);
});