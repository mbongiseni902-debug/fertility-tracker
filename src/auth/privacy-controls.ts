// Privacy-first controls (Lane B, FT-025)

export interface PrivacySettings {
  quickLockEnabled: boolean;
  lockTimeoutMs: number;
  blurOnBackground: boolean;
  discreetMode: boolean;
  hideSensitiveData: boolean;
  requireAuthOnWake: boolean;
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  quickLockEnabled: true,
  lockTimeoutMs: 5 * 60 * 1000,
  blurOnBackground: true,
  discreetMode: false,
  hideSensitiveData: false,
  requireAuthOnWake: true,
};

const STORAGE_KEY = 'fertility_privacy_settings';

export class PrivacyController {
  private settings: PrivacySettings;
  private lockTimer: ReturnType<typeof setTimeout> | null = null;
  private isLocked = false;
  private listeners: Set<(settings: PrivacySettings, isLocked: boolean) => void> = new Set();
  private visibilityListener: (() => void) | null = null;
  private beforeUnloadListener: (() => void) | null = null;

  constructor(initialSettings?: Partial<PrivacySettings>) {
    this.settings = { ...DEFAULT_PRIVACY_SETTINGS, ...initialSettings };
    this.loadSettings();
    this.setupVisibilityHandler();
    this.setupBeforeUnloadHandler();
  }

  private loadSettings(): void {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        this.settings = { ...DEFAULT_PRIVACY_SETTINGS, ...JSON.parse(stored) };
      }
    } catch {
      // Ignore storage errors
    }
  }

  private saveSettings(): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage errors
    }
  }

  private setupVisibilityHandler(): void {
    if (typeof document === 'undefined') return;

    this.visibilityListener = () => {
      if (document.visibilityState === 'hidden') {
        this.onAppBackground();
      } else if (document.visibilityState === 'visible') {
        this.onAppForeground();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  private setupBeforeUnloadHandler(): void {
    if (typeof window === 'undefined') return;

    this.beforeUnloadListener = () => {
      this.onAppBackground();
    };
    window.addEventListener('beforeunload', this.beforeUnloadListener);
  }

  private onAppBackground(): void {
    if (this.settings.blurOnBackground) {
      this.applyBlur(true);
    }
    if (this.settings.quickLockEnabled) {
      this.startLockTimer();
    }
  }

  private onAppForeground(): void {
    this.applyBlur(false);
    this.clearLockTimer();
    if (this.isLocked && this.settings.requireAuthOnWake) {
      this.notifyLockRequired();
    }
  }

  private applyBlur(enabled: boolean): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    if (enabled) {
      root.classList.add('privacy-blur');
    } else {
      root.classList.remove('privacy-blur');
    }
  }

  private startLockTimer(): void {
    this.clearLockTimer();
    this.lockTimer = setTimeout(() => {
      this.lock();
    }, this.settings.lockTimeoutMs);
  }

  private clearLockTimer(): void {
    if (this.lockTimer) {
      clearTimeout(this.lockTimer);
      this.lockTimer = null;
    }
  }

  private notifyLockRequired(): void {
    this.emit();
  }

  getSettings(): PrivacySettings {
    return { ...this.settings };
  }

  updateSettings(partial: Partial<PrivacySettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.saveSettings();
    this.emit();
  }

  resetSettings(): void {
    this.settings = { ...DEFAULT_PRIVACY_SETTINGS };
    this.saveSettings();
    this.emit();
  }

  isAppLocked(): boolean {
    return this.isLocked;
  }

  lock(): void {
    this.isLocked = true;
    this.clearLockTimer();
    this.emit();
  }

  async unlock(authVerify: () => Promise<boolean>): Promise<boolean> {
    const verified = await authVerify();
    if (verified) {
      this.isLocked = false;
      this.emit();
      return true;
    }
    return false;
  }

  forceUnlock(): void {
    this.isLocked = false;
    this.emit();
  }

  shouldHideSensitiveData(): boolean {
    return this.settings.hideSensitiveData || this.settings.discreetMode || this.isLocked;
  }

  shouldBlurContent(): boolean {
    return this.settings.blurOnBackground && document.visibilityState === 'hidden';
  }

  getDiscreetLabel(field: string): string {
    if (!this.settings.discreetMode) return field;
    const discreetLabels: Record<string, string> = {
      'cycle': 'Cycle',
      'period': 'Event',
      'fertile': 'Window',
      'ovulation': 'Marker',
      'temperature': 'Reading',
      'symptom': 'Note',
      'mood': 'Feeling',
      'flow': 'Intensity',
    };
    return discreetLabels[field.toLowerCase()] || 'Data';
  }

  subscribe(listener: (settings: PrivacySettings, isLocked: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.getSettings(), this.isLocked);
    }
  }

  destroy(): void {
    this.clearLockTimer();
    if (this.visibilityListener) {
      document.removeEventListener('visibilitychange', this.visibilityListener);
    }
    if (this.beforeUnloadListener) {
      window.removeEventListener('beforeunload', this.beforeUnloadListener);
    }
    this.listeners.clear();
  }
}

export function createPrivacyController(initialSettings?: Partial<PrivacySettings>): PrivacyController {
  return new PrivacyController(initialSettings);
}

export interface QuickLockUI {
  showLockScreen(onUnlock: () => Promise<boolean>): void;
  hideLockScreen(): void;
  showBlurOverlay(): void;
  hideBlurOverlay(): void;
}

export function createQuickLockUI(): QuickLockUI {
  let lockScreen: HTMLElement | null = null;
  let blurOverlay: HTMLElement | null = null;

  return {
    showLockScreen: async (onUnlock) => {
      if (typeof document === 'undefined') return;

      lockScreen = document.createElement('div');
      lockScreen.id = 'privacy-lock-screen';
      lockScreen.setAttribute('role', 'dialog');
      lockScreen.setAttribute('aria-modal', 'true');
      lockScreen.setAttribute('aria-labelledby', 'lock-title');
      lockScreen.innerHTML = `
        <div class="lock-content">
          <h2 id="lock-title">App Locked</h2>
          <p>Tap to unlock with your credentials</p>
          <button id="unlock-btn" class="btn btn-primary">Unlock</button>
        </div>
      `;
      lockScreen.style.cssText = `
        position: fixed;
        inset: 0;
        background: var(--bg-color, #fff);
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 10000;
        animation: fadeIn 0.2s ease;
      `;
      document.body.appendChild(lockScreen);

      const unlockBtn = lockScreen.querySelector('#unlock-btn') as HTMLButtonElement;
      unlockBtn.addEventListener('click', async () => {
        const verified = await onUnlock();
        if (verified) {
          this.hideLockScreen();
        }
      });

      lockScreen.addEventListener('click', (e) => {
        if (e.target === lockScreen) {
          unlockBtn.click();
        }
      });
    },

    hideLockScreen: () => {
      if (lockScreen) {
        lockScreen.remove();
        lockScreen = null;
      }
    },

    showBlurOverlay: () => {
      if (typeof document === 'undefined') return;

      blurOverlay = document.createElement('div');
      blurOverlay.id = 'privacy-blur-overlay';
      blurOverlay.style.cssText = `
        position: fixed;
        inset: 0;
        background: rgba(255, 255, 255, 0.8);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        z-index: 9999;
        pointer-events: none;
      `;
      document.body.appendChild(blurOverlay);
    },

    hideBlurOverlay: () => {
      if (blurOverlay) {
        blurOverlay.remove();
        blurOverlay = null;
      }
    },
  };
}