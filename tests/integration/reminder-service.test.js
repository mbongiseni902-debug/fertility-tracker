// Reminder service tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ReminderService, createReminderService, DEFAULT_REMINDER_SETTINGS } from '../../src/auth/reminder-service';

test('ReminderService: loads default settings', (t) => {
  const service = createReminderService();
  const settings = service.getSettings();

  assert.deepEqual(settings, DEFAULT_REMINDER_SETTINGS);
});

test('ReminderService: updates settings', (t) => {
  const service = createReminderService();
  service.updateSettings({ dailyCheckin: { enabled: false, time: '21:00' } });

  const settings = service.getSettings();
  assert.equal(settings.dailyCheckin.enabled, false);
  assert.equal(settings.dailyCheckin.time, '21:00');
  assert.equal(settings.bbtReminder.enabled, true);
});

test('ReminderService: creates reminders', (t) => {
  const service = createReminderService();

  const reminder = service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Test Reminder',
    body: 'This is a test',
    frequency: 'daily',
    timeOfDay: '10:00',
    enabled: true,
  });

  assert.ok(reminder.id);
  assert.equal(reminder.title, 'Test Reminder');
  assert.equal(reminder.frequency, 'daily');
  assert.ok(reminder.nextTriggerAt);
});

test('ReminderService: updates reminders', (t) => {
  const service = createReminderService();

  const reminder = service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Original',
    body: 'Body',
    frequency: 'daily',
    timeOfDay: '10:00',
    enabled: true,
  });

  const updated = service.updateReminder(reminder.id, { title: 'Updated', enabled: false });
  assert.ok(updated);
  assert.equal(updated.title, 'Updated');
  assert.equal(updated.enabled, false);
});

test('ReminderService: deletes reminders', (t) => {
  const service = createReminderService();

  const reminder = service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'To Delete',
    body: 'Body',
    frequency: 'once',
    timeOfDay: '10:00',
    enabled: true,
  });

  const deleted = service.deleteReminder(reminder.id);
  assert.equal(deleted, true);

  const found = service.getReminder(reminder.id);
  assert.equal(found, undefined);
});

test('ReminderService: enables/disables reminders', (t) => {
  const service = createReminderService();

  const reminder = service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Test',
    body: 'Body',
    frequency: 'daily',
    timeOfDay: '10:00',
    enabled: false,
  });

  const enabled = service.enableReminder(reminder.id);
  assert.equal(enabled, true);
  assert.equal(service.getReminder(reminder.id)?.enabled, true);

  const disabled = service.disableReminder(reminder.id);
  assert.equal(disabled, true);
  assert.equal(service.getReminder(reminder.id)?.enabled, false);
});

test('ReminderService: calculates next trigger for daily frequency', (t) => {
  const service = createReminderService();

  const reminder = service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Test',
    body: 'Body',
    frequency: 'daily',
    timeOfDay: '10:00',
    enabled: true,
  });

  assert.ok(reminder.nextTriggerAt);
  const nextTrigger = new Date(reminder.nextTriggerAt);
  assert.equal(nextTrigger.getHours(), 10);
  assert.equal(nextTrigger.getMinutes(), 0);
});

test('ReminderService: handles quiet hours', (t) => {
  const service = createReminderService();
  service.updateSettings({ quietHours: { start: '22:00', end: '07:00' } });

  const reminder = service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Test',
    body: 'Body',
    frequency: 'daily',
    timeOfDay: '23:00',
    enabled: true,
  });

  const nextTrigger = new Date(reminder.nextTriggerAt);
  assert.equal(nextTrigger.getHours(), 7);
  assert.equal(nextTrigger.getMinutes(), 0);
});

test('ReminderService: subscribes to changes', (t) => {
  const service = createReminderService();
  let notified = false;

  const unsubscribe = service.subscribe(() => {
    notified = true;
  });

  service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Test',
    body: 'Body',
    frequency: 'daily',
    timeOfDay: '10:00',
    enabled: true,
  });

  assert.equal(notified, true);

  unsubscribe();
  notified = false;
  service.createReminder({
    userId: 'user-1',
    type: 'custom',
    title: 'Test2',
    body: 'Body',
    frequency: 'daily',
    timeOfDay: '10:00',
    enabled: true,
  });
  assert.equal(notified, false);
});

test('ReminderService: requestPermission checks Notification API', async (t) => {
  const service = createReminderService();
  const permission = await service.requestPermission();
  assert.ok(['default', 'granted', 'denied'].includes(permission));
});