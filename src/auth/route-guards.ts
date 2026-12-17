// Route guards and session validation (Lane B, FT-024)

import type { AuthService, Session, User } from './auth';
import type { StorageAdapter } from '../state/manager';

export interface RouteGuardConfig {
  authService: AuthService;
  publicRoutes: string[];
  sessionTokenKey: string;
  refreshTokenKey: string;
}

export interface GuardResult {
  allowed: boolean;
  user?: User;
  session?: Session;
  redirectTo?: string;
  error?: string;
}

export class RouteGuard {
  private config: RouteGuardConfig;

  constructor(config: RouteGuardConfig) {
    this.config = config;
  }

  async validateRoute(path: string): Promise<GuardResult> {
    if (this.config.publicRoutes.includes(path)) {
      return { allowed: true };
    }

    const sessionToken = this.getSessionToken();
    if (!sessionToken) {
      return { allowed: false, redirectTo: '#login', error: 'Authentication required' };
    }

    const user = await this.config.authService.validateSession(sessionToken);
    if (!user) {
      const refreshResult = await this.tryRefreshSession();
      if (!refreshResult) {
        this.clearTokens();
        return { allowed: false, redirectTo: '#login', error: 'Session expired, please login again' };
      }
      return { allowed: true, user: refreshResult.user, session: refreshResult.session };
    }

    return { allowed: true, user };
  }

  private getSessionToken(): string | null {
    try {
      return sessionStorage.getItem(this.config.sessionTokenKey) || localStorage.getItem(this.config.sessionTokenKey);
    } catch {
      return null;
    }
  }

  private getRefreshToken(): string | null {
    try {
      return sessionStorage.getItem(this.config.refreshTokenKey) || localStorage.getItem(this.config.refreshTokenKey);
    } catch {
      return null;
    }
  }

  private async tryRefreshSession(): Promise<{ user: User; session: Session } | null> {
    const refreshToken = this.getRefreshToken();
    if (!refreshToken) return null;

    try {
      const newSession = await this.config.authService.refreshSession(refreshToken);
      this.setTokens(newSession.token, newSession.refreshToken);
      const user = await this.config.authService.validateSession(newSession.token);
      return user ? { user, session: newSession } : null;
    } catch {
      return null;
    }
  }

  setTokens(sessionToken: string, refreshToken: string): void {
    try {
      sessionStorage.setItem(this.config.sessionTokenKey, sessionToken);
      sessionStorage.setItem(this.config.refreshTokenKey, refreshToken);
    } catch {
      // Storage unavailable
    }
  }

  clearTokens(): void {
    try {
      sessionStorage.removeItem(this.config.sessionTokenKey);
      sessionStorage.removeItem(this.config.refreshTokenKey);
      localStorage.removeItem(this.config.sessionTokenKey);
      localStorage.removeItem(this.config.refreshTokenKey);
    } catch {
      // Storage unavailable
    }
  }

  getStoredTokens(): { sessionToken: string | null; refreshToken: string | null } {
    return {
      sessionToken: this.getSessionToken(),
      refreshToken: this.getRefreshToken(),
    };
  }
}

export function createRouteGuard(authService: AuthService): RouteGuard {
  return new RouteGuard({
    authService,
    publicRoutes: ['#login', '#register', '#forgot-password', '#reset-password', '#verify-email', '#landing'],
    sessionTokenKey: 'fertility_session_token',
    refreshTokenKey: 'fertility_refresh_token',
  });
}

export interface OwnershipCheckConfig {
  storage: StorageAdapter;
  entityKind: 'cycle' | 'period-day' | 'fertile-window' | 'ovulation-marker' | 'bbt' | 'cervical-mucus' | 'symptom' | 'mood' | 'ai-insight';
}

export class OwnershipGuard {
  private storage: StorageAdapter;
  private entityKind: OwnershipCheckConfig['entityKind'];

  constructor(config: OwnershipCheckConfig) {
    this.storage = config.storage;
    this.entityKind = config.entityKind;
  }

  async checkOwnership(entityId: string, userId: string): Promise<boolean> {
    const entity = await this.storage.getByUser(this.entityKind, entityId, userId);
    return entity !== null;
  }

  async filterByOwnership(entityIds: string[], userId: string): Promise<string[]> {
    const results = await Promise.all(
      entityIds.map(id => this.checkOwnership(id, userId))
    );
    return entityIds.filter((_, i) => results[i]);
  }
}

export function createOwnershipGuard(storage: StorageAdapter, entityKind: OwnershipCheckConfig['entityKind']): OwnershipGuard {
  return new OwnershipGuard({ storage, entityKind });
}