// Rate limiting and abuse protection (Lane B, FT-034)

export interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  skipSuccessfulRequests: boolean;
  skipFailedRequests: boolean;
  handler?: (key: string, retryAfterMs: number) => void;
}

export interface RateLimitInfo {
  key: string;
  count: number;
  remaining: number;
  resetTime: number;
  limited: boolean;
}

export interface AbuseProtectionConfig {
  enabled: boolean;
  maxFailedLoginsPerIp: number;
  maxFailedLoginsPerUser: number;
  lockoutDurationMs: number;
  suspiciousActivityThreshold: number;
  blockDurationMs: number;
  alertOnAbuse?: (details: AbuseAlert) => void;
}

export interface AbuseAlert {
  type: 'brute_force' | 'credential_stuffing' | 'account_enumeration' | 'suspicious_pattern';
  identifier: string;
  ip?: string;
  userId?: string;
  details: Record<string, unknown>;
  timestamp: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
}

export interface RateLimiterStore {
  increment(key: string, windowMs: number): Promise<{ count: number; resetTime: number }>;
  decrement(key: string): Promise<void>;
  reset(key: string): Promise<void>;
  get(key: string): Promise<{ count: number; resetTime: number } | null>;
}

export class MemoryRateLimiterStore implements RateLimiterStore {
  private store = new Map<string, { count: number; resetTime: number }>();
  private cleanupInterval: ReturnType<typeof setInterval>;

  constructor() {
    this.cleanupInterval = setInterval(() => this.cleanup(), 60000);
  }

  async increment(key: string, windowMs: number): Promise<{ count: number; resetTime: number }> {
    const now = Date.now();
    const existing = this.store.get(key);

    if (!existing || now > existing.resetTime) {
      const resetTime = now + windowMs;
      this.store.set(key, { count: 1, resetTime });
      return { count: 1, resetTime };
    }

    existing.count++;
    return { count: existing.count, resetTime: existing.resetTime };
  }

  async decrement(key: string): Promise<void> {
    const existing = this.store.get(key);
    if (existing && existing.count > 0) {
      existing.count--;
    }
  }

  async reset(key: string): Promise<void> {
    this.store.delete(key);
  }

  async get(key: string): Promise<{ count: number; resetTime: number } | null> {
    const existing = this.store.get(key);
    if (!existing) return null;
    if (Date.now() > existing.resetTime) {
      this.store.delete(key);
      return null;
    }
    return existing;
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, value] of this.store.entries()) {
      if (now > value.resetTime) {
        this.store.delete(key);
      }
    }
  }

  destroy(): void {
    clearInterval(this.cleanupInterval);
    this.store.clear();
  }
}

export class RateLimiter {
  private store: RateLimiterStore;
  private config: RateLimitConfig;

  constructor(store: RateLimiterStore, config: Partial<RateLimitConfig> = {}) {
    this.store = store;
    this.config = {
      windowMs: 15 * 60 * 1000,
      maxRequests: 100,
      keyPrefix: 'ratelimit',
      skipSuccessfulRequests: false,
      skipFailedRequests: false,
      ...config,
    };
  }

  async check(key: string): Promise<RateLimitInfo> {
    const prefixedKey = `${this.config.keyPrefix}:${key}`;
    const result = await this.store.increment(prefixedKey, this.config.windowMs);

    const limited = result.count > this.config.maxRequests;
    const remaining = Math.max(0, this.config.maxRequests - result.count);

    if (limited && this.config.handler) {
      this.config.handler(prefixedKey, result.resetTime - Date.now());
    }

    return {
      key: prefixedKey,
      count: result.count,
      remaining,
      resetTime: result.resetTime,
      limited,
    };
  }

  async consume(key: string): Promise<RateLimitInfo> {
    return this.check(key);
  }

  async reset(key: string): Promise<void> {
    const prefixedKey = `${this.config.keyPrefix}:${key}`;
    await this.store.reset(prefixedKey);
  }

  getConfig(): RateLimitConfig {
    return { ...this.config };
  }
}

export class AbuseProtection {
  private config: AbuseProtectionConfig;
  private failedAttempts = new Map<string, { count: number; firstAttempt: number; lastAttempt: number }>();
  private blockedIps = new Map<string, number>();
  private blockedUsers = new Map<string, number>();

  constructor(config: Partial<AbuseProtectionConfig> = {}) {
    this.config = {
      enabled: true,
      maxFailedLoginsPerIp: 10,
      maxFailedLoginsPerUser: 5,
      lockoutDurationMs: 15 * 60 * 1000,
      suspiciousActivityThreshold: 20,
      blockDurationMs: 60 * 60 * 1000,
      ...config,
    };
  }

  recordFailedLogin(identifier: string, ip?: string, userId?: string): void {
    if (!this.config.enabled) return;

    const now = Date.now();
    const key = ip || identifier;

    let record = this.failedAttempts.get(key);
    if (!record || now - record.firstAttempt > this.config.lockoutDurationMs) {
      record = { count: 1, firstAttempt: now, lastAttempt: now };
    } else {
      record.count++;
      record.lastAttempt = now;
    }
    this.failedAttempts.set(key, record);

    this.checkAbuse(key, ip, userId, record);
  }

  recordSuccessfulLogin(identifier: string, ip?: string): void {
    if (!this.config.enabled) return;
    this.failedAttempts.delete(identifier);
    if (ip) this.failedAttempts.delete(ip);
  }

  isBlocked(ip?: string, userId?: string): { blocked: boolean; reason?: string; retryAfter?: number } {
    if (!this.config.enabled) return { blocked: false };

    const now = Date.now();

    if (ip) {
      const blockedUntil = this.blockedIps.get(ip);
      if (blockedUntil && now < blockedUntil) {
        return { blocked: true, reason: 'IP blocked due to abuse', retryAfter: blockedUntil - now };
      }
    }

    if (userId) {
      const blockedUntil = this.blockedUsers.get(userId);
      if (blockedUntil && now < blockedUntil) {
        return { blocked: true, reason: 'User blocked due to abuse', retryAfter: blockedUntil - now };
      }
    }

    return { blocked: false };
  }

  private checkAbuse(key: string, ip?: string, userId?: string, record?: { count: number; firstAttempt: number; lastAttempt: number }): void {
    const now = Date.now();

    if (ip && record && record.count >= this.config.maxFailedLoginsPerIp) {
      this.blockIp(ip, `Exceeded max failed logins per IP (${record.count})`);
      this.alertAbuse('brute_force', ip, undefined, { count: record.count, windowMs: this.config.lockoutDurationMs });
    }

    if (userId && record && record.count >= this.config.maxFailedLoginsPerUser) {
      this.blockUser(userId, `Exceeded max failed logins per user (${record.count})`);
      this.alertAbuse('brute_force', undefined, userId, { count: record.count, windowMs: this.config.lockoutDurationMs });
    }

    if (record && record.count >= this.config.suspiciousActivityThreshold) {
      this.alertAbuse('suspicious_pattern', ip, userId, { count: record.count, key });
    }
  }

  private blockIp(ip: string, reason: string): void {
    const until = Date.now() + this.config.blockDurationMs;
    this.blockedIps.set(ip, until);
    console.warn(`[AbuseProtection] Blocked IP ${ip}: ${reason}`);
  }

  private blockUser(userId: string, reason: string): void {
    const until = Date.now() + this.config.blockDurationMs;
    this.blockedUsers.set(userId, until);
    console.warn(`[AbuseProtection] Blocked user ${userId}: ${reason}`);
  }

  private alertAbuse(
    type: AbuseAlert['type'],
    ip?: string,
    userId?: string,
    details: Record<string, unknown> = {}
  ): void {
    const alert: AbuseAlert = {
      type,
      identifier: ip || userId || 'unknown',
      ip,
      userId,
      details,
      timestamp: new Date().toISOString(),
      severity: type === 'brute_force' ? 'high' : type === 'credential_stuffing' ? 'critical' : 'medium',
    };

    console.warn('[AbuseProtection] Abuse detected:', alert);

    if (this.config.alertOnAbuse) {
      try {
        this.config.alertOnAbuse(alert);
      } catch {
        // Ignore alert handler errors
      }
    }
  }

  unblockIp(ip: string): boolean {
    return this.blockedIps.delete(ip);
  }

  unblockUser(userId: string): boolean {
    return this.blockedUsers.delete(userId);
  }

  getStats(): {
    failedAttempts: number;
    blockedIps: number;
    blockedUsers: number;
  } {
    return {
      failedAttempts: this.failedAttempts.size,
      blockedIps: this.blockedIps.size,
      blockedUsers: this.blockedUsers.size,
    };
  }

  cleanup(): void {
    const now = Date.now();
    for (const [key, record] of this.failedAttempts.entries()) {
      if (now - record.lastAttempt > this.config.lockoutDurationMs) {
        this.failedAttempts.delete(key);
      }
    }
    for (const [key, until] of this.blockedIps.entries()) {
      if (now > until) this.blockedIps.delete(key);
    }
    for (const [key, until] of this.blockedUsers.entries()) {
      if (now > until) this.blockedUsers.delete(key);
    }
  }
}

export function createRateLimiter(store?: RateLimiterStore, config?: Partial<RateLimitConfig>): RateLimiter {
  return new RateLimiter(store || new MemoryRateLimiterStore(), config);
}

export function createAbuseProtection(config?: Partial<AbuseProtectionConfig>): AbuseProtection {
  return new AbuseProtection(config);
}

export const authRateLimiter = createRateLimiter(new MemoryRateLimiterStore(), {
  windowMs: 15 * 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'auth',
});

export const aiProxyRateLimiter = createRateLimiter(new MemoryRateLimiterStore(), {
  windowMs: 60 * 1000,
  maxRequests: 30,
  keyPrefix: 'ai-proxy',
});

export const abuseProtection = createAbuseProtection();