// Reminder/notification scheduling (Lane B, FT-028)

export type ReminderType =
  | 'daily-checkin'
  | 'bbt-reminder'
  | 'period-expected'
  | 'fertile-window-start'
  | 'fertile-window-peak'
  | 'ovulation-predicted'
  | 'cycle-summary'
  | 'custom';

export type ReminderFrequency = 'once' | 'daily' | 'weekly' | 'monthly' | 'cycle-based';

export interface ReminderConfig {
  id: string;
  userId: string;
  type: ReminderType;
  title: string;
  body: string;
  frequency: ReminderFrequency;
  timeOfDay: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  lastTriggeredAt?: string;
  nextTriggerAt?: string;
  metadata?: Record<string, unknown>;
}

export interface NotificationPayload {
  title: string;
  body: string;
  icon?: string;
  badge?: string;
  tag?: string;
  data?: Record<string, unknown>;
  actions?: NotificationAction[];
  requireInteraction?: boolean;
  silent?: boolean;
}

export interface NotificationAction {
  action: string;
  title: string;
  icon?: string;
}

export interface ReminderSettings {
  dailyCheckin: { enabled: boolean; time: string };
  bbtReminder: { enabled: boolean; time: string };
  periodExpected: { enabled: boolean; daysBefore: number; time: string };
  fertileWindowStart: { enabled: boolean; daysBefore: number; time: string };
  fertileWindowPeak: { enabled: boolean; time: string };
  ovulationPredicted: { enabled: boolean; time: string };
  cycleSummary: { enabled: boolean; dayOfWeek: number; time: string };
  pushEnabled: boolean;
  emailEnabled: boolean;
  quietHours: { start: string; end: string };
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  dailyCheckin: { enabled: true, time: '20:00' },
  bbtReminder: { enabled: true, time: '07:00' },
  periodExpected: { enabled: true, daysBefore: 2, time: '09:00' },
  fertileWindowStart: { enabled: true, daysBefore: 3, time: '09:00' },
  fertileWindowPeak: { enabled: true, time: '09:00' },
  ovulationPredicted: { enabled: true, time: '09:00' },
  cycleSummary: { enabled: true, dayOfWeek: 0, time: '10:00' },
  pushEnabled: true,
  emailEnabled: false,
  quietHours: { start: '22:00', end: '07:00' },
};

const STORAGE_KEY = 'fertility_reminder_settings';
const REMINDERS_KEY = 'fertility_reminders';

export class ReminderService {
  private settings: ReminderSettings;
  private reminders: Map<string, ReminderConfig> = new Map();
  private scheduledTimeouts: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private listeners: Set<(reminders: ReminderConfig[]) => void> = new Set();
  private permissionState: NotificationPermission = 'default';

  constructor() {
    this.settings = { ...DEFAULT_REMINDER_SETTINGS };
    this.loadSettings();
    this.loadReminders();
    this.checkPermission();
  }

  private loadSettings(): void {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        this.settings = { ...DEFAULT_REMINDER_SETTINGS, ...JSON.parse(stored) };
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

  private loadReminders(): void {
    try {
      const stored = localStorage.getItem(REMINDERS_KEY);
      if (stored) {
        const reminders = JSON.parse(stored) as ReminderConfig[];
        for (const r of reminders) {
          this.reminders.set(r.id, r);
          if (r.enabled) {
            this.scheduleReminder(r);
          }
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  private saveReminders(): void {
    try {
      localStorage.setItem(REMINDERS_KEY, JSON.stringify(Array.from(this.reminders.values())));
    } catch {
      // Ignore storage errors
    }
  }

  private async checkPermission(): Promise<void> {
    if (typeof Notification !== 'undefined') {
      this.permissionState = Notification.permission;
    }
  }

  async requestPermission(): Promise<NotificationPermission> {
    if (typeof Notification === 'undefined') {
      return 'denied';
    }
    if (Notification.permission === 'default') {
      this.permissionState = await Notification.requestPermission();
    } else {
      this.permissionState = Notification.permission;
    }
    return this.permissionState;
  }

  getPermissionState(): NotificationPermission {
    return this.permissionState;
  }

  getSettings(): ReminderSettings {
    return { ...this.settings };
  }

  updateSettings(partial: Partial<ReminderSettings>): void {
    this.settings = { ...this.settings, ...partial };
    this.saveSettings();
    this.rescheduleAll();
  }

  getReminders(): ReminderConfig[] {
    return Array.from(this.reminders.values());
  }

  getReminder(id: string): ReminderConfig | undefined {
    return this.reminders.get(id);
  }

  createReminder(config: Omit<ReminderConfig, 'id' | 'createdAt' | 'updatedAt'>): ReminderConfig {
    const now = new Date().toISOString();
    const reminder: ReminderConfig = {
      ...config,
      id: crypto.randomUUID(),
      createdAt: now,
      updatedAt: now,
      nextTriggerAt: this.calculateNextTrigger(config),
    };
    this.reminders.set(reminder.id, reminder);
    this.saveReminders();
    if (reminder.enabled) {
      this.scheduleReminder(reminder);
    }
    this.emit();
    return reminder;
  }

  updateReminder(id: string, partial: Partial<ReminderConfig>): ReminderConfig | null {
    const reminder = this.reminders.get(id);
    if (!reminder) return null;

    const updated: ReminderConfig = {
      ...reminder,
      ...partial,
      id: reminder.id,
      createdAt: reminder.createdAt,
      updatedAt: new Date().toISOString(),
      nextTriggerAt: this.calculateNextTrigger({ ...reminder, ...partial }),
    };

    this.reminders.set(id, updated);
    this.saveReminders();
    this.rescheduleReminder(updated);
    this.emit();
    return updated;
  }

  deleteReminder(id: string): boolean {
    const reminder = this.reminders.get(id);
    if (!reminder) return false;

    this.unscheduleReminder(id);
    this.reminders.delete(id);
    this.saveReminders();
    this.emit();
    return true;
  }

  enableReminder(id: string): boolean {
    const reminder = this.reminders.get(id);
    if (!reminder) return false;

    reminder.enabled = true;
    reminder.updatedAt = new Date().toISOString();
    reminder.nextTriggerAt = this.calculateNextTrigger(reminder);
    this.reminders.set(id, reminder);
    this.saveReminders();
    this.scheduleReminder(reminder);
    this.emit();
    return true;
  }

  disableReminder(id: string): boolean {
    const reminder = this.reminders.get(id);
    if (!reminder) return false;

    reminder.enabled = false;
    reminder.updatedAt = new Date().toISOString();
    this.reminders.set(id, reminder);
    this.saveReminders();
    this.unscheduleReminder(id);
    this.emit();
    return true;
  }

  private calculateNextTrigger(config: Omit<ReminderConfig, 'id' | 'createdAt' | 'updatedAt' | 'nextTriggerAt'>): string {
    const now = new Date();
    const [hours, minutes] = config.timeOfDay.split(':').map(Number);
    let next = new Date(now);
    next.setHours(hours, minutes, 0, 0);

    if (next <= now) {
      switch (config.frequency) {
        case 'daily':
          next.setDate(next.getDate() + 1);
          break;
        case 'weekly':
          next.setDate(next.getDate() + 7);
          break;
        case 'monthly':
          next.setMonth(next.getMonth() + 1);
          break;
        case 'once':
        default:
          next.setDate(next.getDate() + 1);
          break;
      }
    }

    if (this.isInQuietHours(next)) {
      next = this.adjustForQuietHours(next);
    }

    return next.toISOString();
  }

  private isInQuietHours(date: Date): boolean {
    const { start, end } = this.settings.quietHours;
    const [startH, startM] = start.split(':').map(Number);
    const [endH, endM] = end.split(':').map(Number);
    const currentH = date.getHours();
    const currentM = date.getMinutes();

    const currentMinutes = currentH * 60 + currentM;
    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    if (startMinutes <= endMinutes) {
      return currentMinutes >= startMinutes && currentMinutes < endMinutes;
    } else {
      return currentMinutes >= startMinutes || currentMinutes < endMinutes;
    }
  }

  private adjustForQuietHours(date: Date): Date {
    const { end } = this.settings.quietHours;
    const [endH, endM] = end.split(':').map(Number);
    const adjusted = new Date(date);
    adjusted.setHours(endH, endM, 0, 0);
    if (adjusted <= date) {
      adjusted.setDate(adjusted.getDate() + 1);
    }
    return adjusted;
  }

  private scheduleReminder(reminder: ReminderConfig): void {
    if (!reminder.nextTriggerAt) return;

    const triggerTime = new Date(reminder.nextTriggerAt).getTime();
    const now = Date.now();
    const delay = triggerTime - now;

    if (delay <= 0) {
      this.triggerReminder(reminder);
      return;
    }

    const timeoutId = setTimeout(() => {
      this.triggerReminder(reminder);
    }, delay);

    this.scheduledTimeouts.set(reminder.id, timeoutId);
  }

  private unscheduleReminder(id: string): void {
    const timeoutId = this.scheduledTimeouts.get(id);
    if (timeoutId) {
      clearTimeout(timeoutId);
      this.scheduledTimeouts.delete(id);
    }
  }

  private rescheduleReminder(reminder: ReminderConfig): void {
    this.unscheduleReminder(reminder.id);
    if (reminder.enabled) {
      this.scheduleReminder(reminder);
    }
  }

  private rescheduleAll(): void {
    for (const timeoutId of this.scheduledTimeouts.values()) {
      clearTimeout(timeoutId);
    }
    this.scheduledTimeouts.clear();

    for (const reminder of this.reminders.values()) {
      if (reminder.enabled) {
        this.scheduleReminder(reminder);
      }
    }
  }

  private async triggerReminder(reminder: ReminderConfig): Promise<void> {
    this.unscheduleReminder(reminder.id);

    reminder.lastTriggeredAt = new Date().toISOString();
    reminder.nextTriggerAt = this.calculateNextTrigger(reminder);
    reminder.updatedAt = new Date().toISOString();
    this.reminders.set(reminder.id, reminder);
    this.saveReminders();

    if (reminder.enabled && reminder.frequency !== 'once') {
      this.scheduleReminder(reminder);
    }

    if (this.settings.pushEnabled && this.permissionState === 'granted') {
      await this.showNotification({
        title: reminder.title,
        body: reminder.body,
        tag: reminder.id,
        data: { reminderId: reminder.id, type: reminder.type },
        requireInteraction: true,
      });
    }

    this.emit();
  }

  private async showNotification(payload: NotificationPayload): Promise<void> {
    if (typeof Notification === 'undefined' || this.permissionState !== 'granted') {
      return;
    }

    try {
      const notification = new Notification(payload.title, {
        body: payload.body,
        icon: payload.icon,
        badge: payload.badge,
        tag: payload.tag,
        data: payload.data,
        requireInteraction: payload.requireInteraction,
        silent: payload.silent,
      });

      notification.onclick = () => {
        notification.close();
        window.focus();
      };
    } catch {
      // Notification failed
    }
  }

  subscribe(listener: (reminders: ReminderConfig[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const reminders = this.getReminders();
    for (const listener of this.listeners) {
      listener(reminders);
    }
  }

  destroy(): void {
    for (const timeoutId of this.scheduledTimeouts.values()) {
      clearTimeout(timeoutId);
    }
    this.scheduledTimeouts.clear();
    this.listeners.clear();
  }
}

export function createReminderService(): ReminderService {
  return new ReminderService();
}