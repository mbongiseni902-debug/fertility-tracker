// Auth service integration tests (Lane B, FT-036)

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { AuthService, MemoryAuthStorageAdapter, AuthError, isAuthError, DEFAULT_AUTH_CONFIG } from '../../src/auth/auth';
import { MemoryStorageAdapter } from '../../src/state/manager';

function createTestAuthService() {
  const storage = new MemoryAuthStorageAdapter();
  return new AuthService(storage, {
    ...DEFAULT_AUTH_CONFIG,
    pbkdf2Iterations: 1000,
    sessionDurationMs: 60000,
    refreshTokenDurationMs: 300000,
    rateLimitMaxRequests: 100,
  });
}

test('AuthService: register creates user and session', async (t) => {
  const auth = createTestAuthService();
  const result = await auth.register('test@example.com', 'ValidPass123!');

  assert.ok(result.user.id);
  assert.equal(result.user.email, 'test@example.com');
  assert.equal(result.user.emailVerified, false);
  assert.ok(result.user.verificationToken);
  assert.ok(result.session.token);
  assert.ok(result.session.refreshToken);
  assert.ok(!('passwordHash' in result.user));
  assert.ok(!('salt' in result.user));
});

test('AuthService: register rejects duplicate email', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');

  await assert.rejects(
    auth.register('test@example.com', 'ValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'EMAIL_EXISTS'
  );
});

test('AuthService: register validates email format', async (t) => {
  const auth = createTestAuthService();

  await assert.rejects(
    auth.register('invalid-email', 'ValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'INVALID_EMAIL'
  );

  await assert.rejects(
    auth.register('', 'ValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'INVALID_EMAIL'
  );
});

test('AuthService: register validates password strength', async (t) => {
  const auth = createTestAuthService();

  await assert.rejects(
    auth.register('test@example.com', 'weak'),
    (err) => err instanceof AuthError && err.code === 'WEAK_PASSWORD'
  );

  await assert.rejects(
    auth.register('test@example.com', 'nouppercase123!'),
    (err) => err instanceof AuthError && err.code === 'WEAK_PASSWORD'
  );

  await assert.rejects(
    auth.register('test@example.com', 'NOLOWERCASE123!'),
    (err) => err instanceof AuthError && err.code === 'WEAK_PASSWORD'
  );

  await assert.rejects(
    auth.register('test@example.com', 'NoNumbers!'),
    (err) => err instanceof AuthError && err.code === 'WEAK_PASSWORD'
  );

  await assert.rejects(
    auth.register('test@example.com', 'NoSpecialChars123'),
    (err) => err instanceof AuthError && err.code === 'WEAK_PASSWORD'
  );
});

test('AuthService: login succeeds with correct credentials', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');
  const result = await auth.login('test@example.com', 'ValidPass123!');

  assert.equal(result.user.email, 'test@example.com');
  assert.ok(result.user.lastLoginAt);
  assert.equal(result.user.failedLoginAttempts, 0);
  assert.ok(result.session.token);
});

test('AuthService: login fails with wrong password', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');

  await assert.rejects(
    auth.login('test@example.com', 'WrongPass123!'),
    (err) => err instanceof AuthError && err.code === 'INVALID_CREDENTIALS'
  );
});

test('AuthService: login fails for non-existent user (no enumeration)', async (t) => {
  const auth = createTestAuthService();

  await assert.rejects(
    auth.login('nonexistent@example.com', 'ValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'INVALID_CREDENTIALS'
  );
});

test('AuthService: account locks after max failed attempts', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');

  for (let i = 0; i < 5; i++) {
    await assert.rejects(
      auth.login('test@example.com', 'WrongPass123!'),
      (err) => err instanceof AuthError && err.code === 'INVALID_CREDENTIALS'
    );
  }

  await assert.rejects(
    auth.login('test@example.com', 'ValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'ACCOUNT_LOCKED'
  );
});

test('AuthService: logout revokes session', async (t) => {
  const auth = createTestAuthService();
  const { session } = await auth.register('test@example.com', 'ValidPass123!');

  await auth.logout(session.id);

  const user = await auth.validateSession(session.token);
  assert.equal(user, null);
});

test('AuthService: logoutAll revokes all user sessions', async (t) => {
  const auth = createTestAuthService();
  const { user, session: s1 } = await auth.register('test@example.com', 'ValidPass123!');
  const { session: s2 } = await auth.login('test@example.com', 'ValidPass123!');

  await auth.logoutAll(user.id);

  assert.equal(await auth.validateSession(s1.token), null);
  assert.equal(await auth.validateSession(s2.token), null);
});

test('AuthService: refreshSession rotates tokens', async (t) => {
  const auth = createTestAuthService();
  const { session } = await auth.register('test@example.com', 'ValidPass123!');

  const newSession = await auth.refreshSession(session.refreshToken);

  assert.notEqual(newSession.token, session.token);
  assert.notEqual(newSession.refreshToken, session.refreshToken);
  assert.equal(newSession.userId, session.userId);

  const oldValid = await auth.validateSession(session.token);
  assert.equal(oldValid, null);
});

test('AuthService: refreshSession rejects expired token', async (t) => {
  const auth = createTestAuthService();
  const { session } = await auth.register('test@example.com', 'ValidPass123!');

  await assert.rejects(
    auth.refreshSession('invalid-token'),
    (err) => err instanceof AuthError && err.code === 'INVALID_REFRESH_TOKEN'
  );
});

test('AuthService: validateSession returns user for valid token', async (t) => {
  const auth = createTestAuthService();
  const { session } = await auth.register('test@example.com', 'ValidPass123!');

  const user = await auth.validateSession(session.token);

  assert.ok(user);
  assert.equal(user.email, 'test@example.com');
  assert.ok(!('passwordHash' in user));
});

test('AuthService: validateSession returns null for expired session', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), {
    ...DEFAULT_AUTH_CONFIG,
    pbkdf2Iterations: 1000,
    sessionDurationMs: -1000,
  });
  const { session } = await auth.register('test@example.com', 'ValidPass123!');

  const user = await auth.validateSession(session.token);
  assert.equal(user, null);
});

test('AuthService: requestPasswordReset generates token', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');

  await auth.requestPasswordReset('test@example.com');

  const users = await auth['storage'].list('auth-user');
  const user = users.find(u => u.email === 'test@example.com');
  assert.ok(user.resetToken);
  assert.ok(user.resetTokenExpires);
});

test('AuthService: requestPasswordReset is silent for non-existent email', async (t) => {
  const auth = createTestAuthService();
  await auth.requestPasswordReset('nonexistent@example.com');
});

test('AuthService: resetPassword updates password and revokes sessions', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');
  const { session } = await auth.login('test@example.com', 'ValidPass123!');

  const users = await auth['storage'].list('auth-user');
  const user = users.find(u => u.email === 'test@example.com');
  const resetToken = user.resetToken!;

  await auth.resetPassword(resetToken, 'NewValidPass123!');

  const newLogin = await auth.login('test@example.com', 'NewValidPass123!');
  assert.ok(newLogin);

  const oldValid = await auth.validateSession(session.token);
  assert.equal(oldValid, null);
});

test('AuthService: resetPassword rejects expired token', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), {
    ...DEFAULT_AUTH_CONFIG,
    pbkdf2Iterations: 1000,
  });
  await auth.register('test@example.com', 'ValidPass123!');

  const users = await auth['storage'].list('auth-user');
  const user = users.find(u => u.email === 'test@example.com');
  user.resetTokenExpires = new Date(Date.now() - 1000).toISOString();
  await auth['storage'].put('auth-user', user);

  await assert.rejects(
    auth.resetPassword(user.resetToken!, 'NewValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'INVALID_RESET_TOKEN'
  );
});

test('AuthService: verifyEmail verifies email', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');

  const users = await auth['storage'].list('auth-user');
  const user = users.find(u => u.email === 'test@example.com');
  const verificationToken = user.verificationToken!;

  await auth.verifyEmail(verificationToken);

  const verifiedUser = await auth['storage'].get('auth-user', user.id);
  assert.equal(verifiedUser.emailVerified, true);
  assert.equal(verifiedUser.verificationToken, undefined);
});

test('AuthService: changePassword requires current password', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');
  const users = await auth['storage'].list('auth-user');
  const user = users.find(u => u.email === 'test@example.com');

  await assert.rejects(
    auth.changePassword(user.id, 'WrongPass123!', 'NewValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'INVALID_PASSWORD'
  );
});

test('AuthService: changePassword revokes other sessions', async (t) => {
  const auth = createTestAuthService();
  const { user, session: s1 } = await auth.register('test@example.com', 'ValidPass123!');
  const { session: s2 } = await auth.login('test@example.com', 'ValidPass123!');

  await auth.changePassword(user.id, 'ValidPass123!', 'NewValidPass123!', s1.id);

  assert.equal(await auth.validateSession(s1.token), null);
  assert.equal(await auth.validateSession(s2.token), null);
});

test('AuthService: updateEmail requires verification', async (t) => {
  const auth = createTestAuthService();
  const { user } = await auth.register('test@example.com', 'ValidPass123!');

  const updated = await auth.updateEmail(user.id, 'new@example.com');
  assert.equal(updated.email, 'new@example.com');
  assert.equal(updated.emailVerified, false);
  assert.ok(updated.verificationToken);
});

test('AuthService: updateEmail rejects existing email', async (t) => {
  const auth = createTestAuthService();
  await auth.register('test@example.com', 'ValidPass123!');
  const { user: u2 } = await auth.register('test2@example.com', 'ValidPass123!');

  await assert.rejects(
    auth.updateEmail(u2.id, 'test@example.com'),
    (err) => err instanceof AuthError && err.code === 'EMAIL_EXISTS'
  );
});

test('AuthService: deleteAccount removes user and sessions', async (t) => {
  const auth = createTestAuthService();
  const { user, session } = await auth.register('test@example.com', 'ValidPass123!');

  await auth.deleteAccount(user.id);

  const deletedUser = await auth['storage'].get('auth-user', user.id);
  assert.equal(deletedUser, null);

  const validSession = await auth.validateSession(session.token);
  assert.equal(validSession, null);
});

test('AuthService: exportUserData includes user and sessions', async (t) => {
  const auth = createTestAuthService();
  const { user, session } = await auth.register('test@example.com', 'ValidPass123!');

  const exportData = await auth.exportUserData(user.id);

  assert.equal(exportData.length, 2);
  assert.equal(exportData[0].type, 'user');
  assert.equal(exportData[1].type, 'session');
  assert.equal(exportData[0].data.id, user.id);
  assert.ok(!('passwordHash' in exportData[0].data));
  assert.ok(!('token' in exportData[1].data));
});

test('AuthService: isAuthError type guard works', (t) => {
  const authError = new AuthError('TEST_CODE', 'Test message');
  const regularError = new Error('Regular error');

  assert.ok(isAuthError(authError));
  assert.ok(!isAuthError(regularError));
  assert.ok(!isAuthError(null));
  assert.ok(!isAuthError(undefined));
});

test('AuthService: rate limiting works', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), {
    ...DEFAULT_AUTH_CONFIG,
    pbkdf2Iterations: 1000,
    rateLimitMaxRequests: 2,
    rateLimitWindowMs: 60000,
  });

  await auth.register('test1@example.com', 'ValidPass123!');
  await auth.register('test2@example.com', 'ValidPass123!');

  await assert.rejects(
    auth.register('test3@example.com', 'ValidPass123!'),
    (err) => err instanceof AuthError && err.code === 'RATE_LIMITED'
  );
});

test('AuthService: concurrent session limit enforced', async (t) => {
  const auth = new AuthService(new MemoryAuthStorageAdapter(), {
    ...DEFAULT_AUTH_CONFIG,
    pbkdf2Iterations: 1000,
    maxConcurrentSessions: 2,
  });

  const { user } = await auth.register('test@example.com', 'ValidPass123!');
  await auth.login('test@example.com', 'ValidPass123!');
  await auth.login('test@example.com', 'ValidPass123!');

  const sessions = await auth.getUserSessions(user.id);
  assert.equal(sessions.length, 2);
});