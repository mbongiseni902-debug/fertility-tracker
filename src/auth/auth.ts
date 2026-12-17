// Auth module — Lane B (FT-022, FT-023, FT-024, FT-032, FT-034)
import type { StorageAdapter } from '../state/manager';

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  salt: string;
  iterations: number;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  failedLoginAttempts: number;
  lockedUntil?: string;
  emailVerified: boolean;
  verificationToken?: string;
  verificationTokenExpires?: string;
  resetToken?: string;
  resetTokenExpires?: string;
}

export interface Session {
  id: string;
  userId: string;
  token: string;
  refreshToken: string;
  expiresAt: string;
  refreshExpiresAt: string;
  createdAt: string;
  lastActivityAt: string;
  userAgent?: string;
  ipHash?: string;
  deviceFingerprint?: string;
  revoked: boolean;
}

export interface AuthConfig {
  passwordMinLength: number;
  passwordMaxLength: number;
  maxFailedAttempts: number;
  lockoutDurationMs: number;
  sessionDurationMs: number;
  refreshTokenDurationMs: number;
  tokenLength: number;
  pbkdf2Iterations: number;
  pbkdf2KeyLength: number;
  pbkdf2Algorithm: string;
  rateLimitWindowMs: number;
  rateLimitMaxRequests: number;
  maxConcurrentSessions: number;
  sessionIdleTimeoutMs: number;
  slidingWindowRefresh: boolean;
}

export const DEFAULT_AUTH_CONFIG: AuthConfig = {
  passwordMinLength: 12,
  passwordMaxLength: 128,
  maxFailedAttempts: 5,
  lockoutDurationMs: 15 * 60 * 1000,
  sessionDurationMs: 30 * 60 * 1000,
  refreshTokenDurationMs: 7 * 24 * 60 * 60 * 1000,
  tokenLength: 32,
  pbkdf2Iterations: 100000,
  pbkdf2KeyLength: 32,
  pbkdf2Algorithm: 'PBKDF2',
  rateLimitWindowMs: 15 * 60 * 1000,
  rateLimitMaxRequests: 10,
  maxConcurrentSessions: 5,
  sessionIdleTimeoutMs: 24 * 60 * 60 * 1000,
  slidingWindowRefresh: true,
};

const ENTITY_USER = 'auth-user' as const;
const ENTITY_SESSION = 'auth-session' as const;
const ENTITY_RATE_LIMIT = 'auth-rate-limit' as const;

export class AuthService {
  private storage: StorageAdapter;
  private config: AuthConfig;
  private rateLimitStore: Map<string, { count: number; windowStart: number }> = new Map();

  constructor(storage: StorageAdapter, config: Partial<AuthConfig> = {}) {
    this.storage = storage;
    this.config = { ...DEFAULT_AUTH_CONFIG, ...config };
    this.enforceSessionLimits();
  }

  private async enforceSessionLimits(): Promise<void> {
    const sessions = await this.storage.list<Session>(ENTITY_SESSION);
    const now = Date.now();
    for (const session of sessions) {
      if (session.revoked || new Date(session.expiresAt).getTime() < now) {
        await this.storage.del(ENTITY_SESSION, session.id);
      }
    }
  }

  async register(email: string, password: string, userAgent?: string, deviceFingerprint?: string): Promise<{ user: User; session: Session }> {
    this.validateEmail(email);
    this.validatePassword(password);
    await this.checkRateLimit(`register:${email}`);

    const existing = await this.getUserByEmail(email);
    if (existing) {
      throw new AuthError('EMAIL_EXISTS', 'An account with this email already exists');
    }

    const { hash, salt } = await this.hashPassword(password);
    const now = new Date().toISOString();
    const user: User = {
      id: crypto.randomUUID(),
      email: email.toLowerCase().trim(),
      passwordHash: hash,
      salt,
      iterations: this.config.pbkdf2Iterations,
      createdAt: now,
      updatedAt: now,
      failedLoginAttempts: 0,
      emailVerified: false,
      verificationToken: this.generateToken(),
      verificationTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    };

    await this.storage.put(ENTITY_USER, user);
    const session = await this.createSession(user.id, userAgent, deviceFingerprint);
    return { user: this.sanitizeUser(user), session };
  }

  async login(email: string, password: string, userAgent?: string, deviceFingerprint?: string): Promise<{ user: User; session: Session }> {
    this.validateEmail(email);
    await this.checkRateLimit(`login:${email}`);

    const user = await this.getUserByEmail(email);
    if (!user) {
      await this.recordFailedAttempt(email);
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
    }

    if (user.lockedUntil && new Date(user.lockedUntil) > new Date()) {
      throw new AuthError('ACCOUNT_LOCKED', 'Account temporarily locked due to failed attempts');
    }

    const valid = await this.verifyPassword(password, user.passwordHash, user.salt, user.iterations);
    if (!valid) {
      await this.recordFailedAttempt(user.id);
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password');
    }

    await this.resetFailedAttempts(user.id);
    const now = new Date().toISOString();
    const updatedUser = { ...user, lastLoginAt: now, updatedAt: now, failedLoginAttempts: 0, lockedUntil: undefined };
    await this.storage.put(ENTITY_USER, updatedUser);

    const session = await this.createSession(user.id, userAgent, deviceFingerprint);
    return { user: this.sanitizeUser(updatedUser), session };
  }

  async logout(sessionId: string): Promise<void> {
    await this.revokeSession(sessionId);
  }

  async logoutAll(userId: string): Promise<void> {
    await this.revokeAllUserSessions(userId);
  }

  async getUserSessions(userId: string): Promise<Omit<Session, 'token' | 'refreshToken'>[]> {
    const sessions = await this.storage.list<Session>(ENTITY_SESSION);
    return sessions
      .filter(s => s.userId === userId && !s.revoked)
      .map(s => this.sanitizeSession(s));
  }

  async refreshSession(refreshToken: string): Promise<Session> {
    const sessions = await this.storage.list<Session>(ENTITY_SESSION);
    const session = sessions.find(s => s.refreshToken === refreshToken && !s.revoked);
    if (!session) {
      throw new AuthError('INVALID_REFRESH_TOKEN', 'Invalid or expired refresh token');
    }
    if (new Date(session.refreshExpiresAt) < new Date()) {
      await this.storage.del(ENTITY_SESSION, session.id);
      throw new AuthError('REFRESH_TOKEN_EXPIRED', 'Refresh token expired, please login again');
    }

    const now = Date.now();
    const newToken = this.generateToken();
    const newRefreshToken = this.generateToken();
    const newSession: Session = {
      ...session,
      id: crypto.randomUUID(),
      token: newToken,
      refreshToken: newRefreshToken,
      expiresAt: new Date(now + this.config.sessionDurationMs).toISOString(),
      refreshExpiresAt: new Date(now + this.config.refreshTokenDurationMs).toISOString(),
      createdAt: new Date(now).toISOString(),
      lastActivityAt: new Date(now).toISOString(),
      revoked: false,
    };
    await this.storage.put(ENTITY_SESSION, newSession);
    await this.revokeSession(session.id);
    return newSession;
  }

  async revokeSession(sessionId: string): Promise<void> {
    const session = await this.storage.get<Session>(ENTITY_SESSION, sessionId);
    if (session) {
      const revoked = { ...session, revoked: true };
      await this.storage.put(ENTITY_SESSION, revoked);
    }
  }

  async revokeAllUserSessions(userId: string, exceptSessionId?: string): Promise<void> {
    const sessions = await this.storage.list<Session>(ENTITY_SESSION);
    for (const session of sessions.filter(s => s.userId === userId && s.id !== exceptSessionId)) {
      await this.revokeSession(session.id);
    }
  }

  async validateSession(token: string): Promise<User | null> {
    const sessions = await this.storage.list<Session>(ENTITY_SESSION);
    const session = sessions.find(s => s.token === token && !s.revoked);
    if (!session || new Date(session.expiresAt) < new Date()) {
      if (session) await this.storage.del(ENTITY_SESSION, session.id);
      return null;
    }

    const now = Date.now();
    const idleMs = now - new Date(session.lastActivityAt).getTime();
    if (idleMs > this.config.sessionIdleTimeoutMs) {
      await this.revokeSession(session.id);
      return null;
    }

    if (this.config.slidingWindowRefresh) {
      const updatedSession = { ...session, lastActivityAt: new Date(now).toISOString() };
      await this.storage.put(ENTITY_SESSION, updatedSession);
    }

    const user = await this.storage.get<User>(ENTITY_USER, session.userId);
    return user ? this.sanitizeUser(user) : null;
  }

  async requestPasswordReset(email: string): Promise<void> {
    this.validateEmail(email);
    await this.checkRateLimit(`reset:${email}`);

    const user = await this.getUserByEmail(email);
    if (!user) {
      return;
    }

    const resetToken = this.generateToken();
    const resetTokenExpires = new Date(Date.now() + 60 * 60 * 1000).toISOString();
    const updatedUser = { ...user, resetToken, resetTokenExpires, updatedAt: new Date().toISOString() };
    await this.storage.put(ENTITY_USER, updatedUser);

    console.log(`Password reset token for ${email}: ${resetToken}`);
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    this.validatePassword(newPassword);

    const users = await this.storage.list<User>(ENTITY_USER);
    const user = users.find(u => u.resetToken === token);
    if (!user || !user.resetTokenExpires || new Date(user.resetTokenExpires) < new Date()) {
      throw new AuthError('INVALID_RESET_TOKEN', 'Invalid or expired reset token');
    }

    const { hash, salt } = await this.hashPassword(newPassword);
    const updatedUser = {
      ...user,
      passwordHash: hash,
      salt,
      iterations: this.config.pbkdf2Iterations,
      resetToken: undefined,
      resetTokenExpires: undefined,
      failedLoginAttempts: 0,
      lockedUntil: undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.storage.put(ENTITY_USER, updatedUser);
    await this.logoutAll(user.id);
  }

  async verifyEmail(token: string): Promise<void> {
    const users = await this.storage.list<User>(ENTITY_USER);
    const user = users.find(u => u.verificationToken === token);
    if (!user || !user.verificationTokenExpires || new Date(user.verificationTokenExpires) < new Date()) {
      throw new AuthError('INVALID_VERIFICATION_TOKEN', 'Invalid or expired verification token');
    }

    const updatedUser = {
      ...user,
      emailVerified: true,
      verificationToken: undefined,
      verificationTokenExpires: undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.storage.put(ENTITY_USER, updatedUser);
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string, currentSessionId?: string): Promise<void> {
    this.validatePassword(newPassword);
    const user = await this.storage.get<User>(ENTITY_USER, userId);
    if (!user) throw new AuthError('USER_NOT_FOUND', 'User not found');

    const valid = await this.verifyPassword(currentPassword, user.passwordHash, user.salt, user.iterations);
    if (!valid) throw new AuthError('INVALID_PASSWORD', 'Current password is incorrect');

    const { hash, salt } = await this.hashPassword(newPassword);
    const updatedUser = {
      ...user,
      passwordHash: hash,
      salt,
      iterations: this.config.pbkdf2Iterations,
      updatedAt: new Date().toISOString(),
    };
    await this.storage.put(ENTITY_USER, updatedUser);
    await this.revokeAllUserSessions(userId, currentSessionId);
  }

  async updateEmail(userId: string, newEmail: string, currentSessionId?: string): Promise<User> {
    this.validateEmail(newEmail);
    const existing = await this.getUserByEmail(newEmail);
    if (existing && existing.id !== userId) {
      throw new AuthError('EMAIL_EXISTS', 'Email already in use');
    }

    const user = await this.storage.get<User>(ENTITY_USER, userId);
    if (!user) throw new AuthError('USER_NOT_FOUND', 'User not found');

    const updatedUser = {
      ...user,
      email: newEmail.toLowerCase().trim(),
      emailVerified: false,
      verificationToken: this.generateToken(),
      verificationTokenExpires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await this.storage.put(ENTITY_USER, updatedUser);
    await this.revokeAllUserSessions(userId, currentSessionId);
    return this.sanitizeUser(updatedUser);
  }

  async deleteAccount(userId: string): Promise<void> {
    await this.logoutAll(userId);
    await this.storage.del(ENTITY_USER, userId);
  }

  async exportUserData(userId: string): Promise<Record<string, unknown>[]> {
    const user = await this.storage.get<User>(ENTITY_USER, userId);
    if (!user) throw new AuthError('USER_NOT_FOUND', 'User not found');

    const sessions = (await this.storage.list<Session>(ENTITY_SESSION)).filter(s => s.userId === userId);
    return [
      { type: 'user', data: this.sanitizeUser(user) },
      ...sessions.map(s => ({ type: 'session', data: this.sanitizeSession(s) })),
    ];
  }

  private async createSession(userId: string, userAgent?: string, deviceFingerprint?: string): Promise<Session> {
    await this.pruneUserSessions(userId);

    const now = Date.now();
    const token = this.generateToken();
    const refreshToken = this.generateToken();
    const session: Session = {
      id: crypto.randomUUID(),
      userId,
      token,
      refreshToken,
      expiresAt: new Date(now + this.config.sessionDurationMs).toISOString(),
      refreshExpiresAt: new Date(now + this.config.refreshTokenDurationMs).toISOString(),
      createdAt: new Date(now).toISOString(),
      lastActivityAt: new Date(now).toISOString(),
      userAgent,
      ipHash: await this.hashIP('unknown'),
      deviceFingerprint,
      revoked: false,
    };
    await this.storage.put(ENTITY_SESSION, session);
    return session;
  }

  private async pruneUserSessions(userId: string): Promise<void> {
    const sessions = (await this.storage.list<Session>(ENTITY_SESSION))
      .filter(s => s.userId === userId && !s.revoked)
      .sort((a, b) => new Date(a.lastActivityAt).getTime() - new Date(b.lastActivityAt).getTime());

    while (sessions.length >= this.config.maxConcurrentSessions) {
      const oldest = sessions.shift();
      if (oldest) await this.storage.del(ENTITY_SESSION, oldest.id);
    }
  }

  private async getUserByEmail(email: string): Promise<User | null> {
    const users = await this.storage.list<User>(ENTITY_USER);
    return users.find(u => u.email === email.toLowerCase().trim()) ?? null;
  }

  private async recordFailedAttempt(identifier: string): Promise<void> {
    const users = await this.storage.list<User>(ENTITY_USER);
    const user = users.find(u => u.id === identifier || u.email === identifier.toLowerCase().trim());
    if (!user) return;

    const attempts = user.failedLoginAttempts + 1;
    const lockedUntil = attempts >= this.config.maxFailedAttempts
      ? new Date(Date.now() + this.config.lockoutDurationMs).toISOString()
      : undefined;

    const updatedUser = { ...user, failedLoginAttempts: attempts, lockedUntil, updatedAt: new Date().toISOString() };
    await this.storage.put(ENTITY_USER, updatedUser);
  }

  private async resetFailedAttempts(userId: string): Promise<void> {
    const user = await this.storage.get<User>(ENTITY_USER, userId);
    if (!user) return;
    const updatedUser = { ...user, failedLoginAttempts: 0, lockedUntil: undefined, updatedAt: new Date().toISOString() };
    await this.storage.put(ENTITY_USER, updatedUser);
  }

  private async hashPassword(password: string): Promise<{ hash: string; salt: string }> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const saltB64 = btoa(String.fromCharCode(...salt));
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const hashBuffer = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: this.config.pbkdf2Iterations, hash: 'SHA-256' },
      keyMaterial,
      this.config.pbkdf2KeyLength * 8
    );
    const hash = btoa(String.fromCharCode(...new Uint8Array(hashBuffer)));
    return { hash, salt: saltB64 };
  }

  private async verifyPassword(password: string, hash: string, saltB64: string, iterations: number): Promise<boolean> {
    const salt = Uint8Array.from(atob(saltB64), c => c.charCodeAt(0));
    const encoder = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const hashBuffer = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
      keyMaterial,
      this.config.pbkdf2KeyLength * 8
    );
    const computedHash = btoa(String.fromCharCode(...new Uint8Array(hashBuffer)));
    return this.timingSafeEqual(hash, computedHash);
  }

  private timingSafeEqual(a: string, b: string): boolean {
    if (a.length !== b.length) return false;
    let result = 0;
    for (let i = 0; i < a.length; i++) {
      result |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return result === 0;
  }

  private generateToken(): string {
    const bytes = crypto.getRandomValues(new Uint8Array(this.config.tokenLength));
    return btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, '').slice(0, this.config.tokenLength);
  }

  private async hashIP(ip: string): Promise<string> {
    const encoder = new TextEncoder();
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(ip));
    return btoa(String.fromCharCode(...new Uint8Array(hashBuffer))).slice(0, 16);
  }

  private async checkRateLimit(key: string): Promise<void> {
    const now = Date.now();
    const record = this.rateLimitStore.get(key);
    if (!record || now - record.windowStart > this.config.rateLimitWindowMs) {
      this.rateLimitStore.set(key, { count: 1, windowStart: now });
      return;
    }
    if (record.count >= this.config.rateLimitMaxRequests) {
      throw new AuthError('RATE_LIMITED', 'Too many requests, please try again later');
    }
    record.count++;
  }

  private validateEmail(email: string): void {
    if (!email || typeof email !== 'string') {
      throw new AuthError('INVALID_EMAIL', 'Email is required');
    }
    const trimmed = email.trim();
    if (trimmed.length > 254) {
      throw new AuthError('INVALID_EMAIL', 'Email too long');
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new AuthError('INVALID_EMAIL', 'Invalid email format');
    }
  }

  private validatePassword(password: string): void {
    if (!password || typeof password !== 'string') {
      throw new AuthError('INVALID_PASSWORD', 'Password is required');
    }
    if (password.length < this.config.passwordMinLength) {
      throw new AuthError('WEAK_PASSWORD', `Password must be at least ${this.config.passwordMinLength} characters`);
    }
    if (password.length > this.config.passwordMaxLength) {
      throw new AuthError('INVALID_PASSWORD', 'Password too long');
    }
    if (!/[A-Z]/.test(password)) {
      throw new AuthError('WEAK_PASSWORD', 'Password must contain at least one uppercase letter');
    }
    if (!/[a-z]/.test(password)) {
      throw new AuthError('WEAK_PASSWORD', 'Password must contain at least one lowercase letter');
    }
    if (!/[0-9]/.test(password)) {
      throw new AuthError('WEAK_PASSWORD', 'Password must contain at least one number');
    }
    if (!/[^A-Za-z0-9]/.test(password)) {
      throw new AuthError('WEAK_PASSWORD', 'Password must contain at least one special character');
    }
  }

  private sanitizeUser(user: User): Omit<User, 'passwordHash' | 'salt' | 'verificationToken' | 'verificationTokenExpires' | 'resetToken' | 'resetTokenExpires'> {
    const { passwordHash, salt, verificationToken, verificationTokenExpires, resetToken, resetTokenExpires, ...rest } = user;
    return rest;
  }

  private sanitizeSession(session: Session): Omit<Session, 'token' | 'refreshToken'> {
    const { token, refreshToken, ...rest } = session;
    return rest;
  }
}

export class AuthError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

export function isAuthError(error: unknown): error is AuthError {
  return error instanceof AuthError;
}