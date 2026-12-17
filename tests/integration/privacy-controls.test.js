// Privacy controls tests (Lane B, FT-036)

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { PrivacyController, createPrivacyController, DEFAULT_PRIVACY_SETTINGS } from '../../src/auth/privacy-controls';

test('PrivacyController: loads default settings', (t) => {
  const controller = createPrivacyController();
  const settings = controller.getSettings();

  assert.deepEqual(settings, DEFAULT_PRIVACY_SETTINGS);
});

test('PrivacyController: updates settings', (t) => {
  const controller = createPrivacyController();
  controller.updateSettings({ discreetMode: true, lockTimeoutMs: 10000 });

  const settings = controller.getSettings();
  assert.equal(settings.discreetMode, true);
  assert.equal(settings.lockTimeoutMs, 10000);
  assert.equal(settings.quickLockEnabled, true);
});

test('PrivacyController: lock and unlock', async (t) => {
  const controller = createPrivacyController({ quickLockEnabled: true, lockTimeoutMs: 100 });

  controller.lock();
  assert.equal(controller.isAppLocked(), true);

  const unlocked = await controller.unlock(async () => true);
  assert.equal(unlocked, true);
  assert.equal(controller.isAppLocked(), false);
});

test('PrivacyController: unlock fails with false verification', async (t) => {
  const controller = createPrivacyController();

  controller.lock();
  const unlocked = await controller.unlock(async () => false);
  assert.equal(unlocked, false);
  assert.equal(controller.isAppLocked(), true);
});

test('PrivacyController: forceUnlock bypasses verification', (t) => {
  const controller = createPrivacyController();

  controller.lock();
  controller.forceUnlock();
  assert.equal(controller.isAppLocked(), false);
});

test('PrivacyController: shouldHideSensitiveData returns true when locked', (t) => {
  const controller = createPrivacyController();

  controller.lock();
  assert.equal(controller.shouldHideSensitiveData(), true);

  controller.forceUnlock();
  assert.equal(controller.shouldHideSensitiveData(), false);
});

test('PrivacyController: shouldHideSensitiveData returns true in discreet mode', (t) => {
  const controller = createPrivacyController();

  controller.updateSettings({ discreetMode: true });
  assert.equal(controller.shouldHideSensitiveData(), true);
});

test('PrivacyController: getDiscreetLabel returns discreet labels', (t) => {
  const controller = createPrivacyController();

  controller.updateSettings({ discreetMode: true });
  assert.equal(controller.getDiscreetLabel('cycle'), 'Cycle');
  assert.equal(controller.getDiscreetLabel('period'), 'Event');
  assert.equal(controller.getDiscreetLabel('temperature'), 'Reading');
  assert.equal(controller.getDiscreetLabel('unknown'), 'Data');
});

test('PrivacyController: subscribe notifies on changes', (t) => {
  const controller = createPrivacyController();
  let notified = false;

  const unsubscribe = controller.subscribe(() => {
    notified = true;
  });

  controller.updateSettings({ discreetMode: true });
  assert.equal(notified, true);

  unsubscribe();
  notified = false;
  controller.updateSettings({ discreetMode: false });
  assert.equal(notified, false);
});