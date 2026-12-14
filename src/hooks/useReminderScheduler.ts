import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import {
  beginUpdateNotification,
  endUpdateNotification,
  resolveUpdateMode,
  useInstallStore,
} from '../store/installStore';
import type { ReminderSettings } from '../types/catalog';

const ONE_DAY_SECS = 24 * 60 * 60;
const SEVEN_DAYS_SECS = 7 * ONE_DAY_SECS;
const THIRTY_DAYS_SECS = 30 * ONE_DAY_SECS;

export async function ensureNotificationPermission(): Promise<boolean> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) {
      const perm = await requestPermission();
      granted = perm === 'granted';
    }
    return granted;
  } catch {
    return false;
  }
}

export async function sendTestNotification(): Promise<boolean> {
  const granted = await ensureNotificationPermission();
  if (!granted) return false;
  try {
    await sendNotification({
      title: 'GetX Reminders Active',
      body: 'You will receive native Windows notifications for app updates and safety audits.',
    });
    return true;
  } catch {
    return false;
  }
}

export function useReminderScheduler() {
  const checkUpdates = useInstallStore(s => s.checkUpdates);
  const runSafetyAudit = useInstallStore(s => s.runSafetyAudit);
  const saveReminderSettings = useInstallStore(s => s.saveReminderSettings);
  const setActiveNav = useInstallStore(s => s.setActiveNav);
  const initialized = useInstallStore(s => s.initialized);
  const updatePrefsLoaded = useInstallStore(s => s.updatePrefsLoaded);
  const onboardingCompleted = useInstallStore(s => s.onboardingCompleted);

  const runningRef = useRef(false);

  useEffect(() => {
    async function evaluateReminders() {
      if (runningRef.current) return;
      const appState = useInstallStore.getState();
      if (!appState.initialized || !appState.updatePrefsLoaded || !appState.onboardingCompleted) return;
      runningRef.current = true;

      try {
        const settings = await invoke<ReminderSettings>('get_reminder_settings');
        const nowSecs = Math.floor(Date.now() / 1000);
        let updated = { ...settings };
        let changed = false;

        // Do not treat a missing first-run timestamp as an overdue reminder.
        if (settings.lastUpdateNotifiedAt === null) {
          updated = { ...updated, lastUpdateNotifiedAt: nowSecs };
          changed = true;
        }

        // 1. Update reminder check
        if (
          settings.lastUpdateNotifiedAt !== null &&
          settings.updateReminder !== 'off' &&
          useInstallStore.getState().updatePrefs.schedule !== 'manual'
        ) {
          const threshold =
            settings.updateReminder === 'weekly' ? SEVEN_DAYS_SECS : ONE_DAY_SECS;
          const elapsed = nowSecs - settings.lastUpdateNotifiedAt;

          if (elapsed >= threshold) {
            const lastCheckAt = useInstallStore.getState().lastUpdateCheckAt;
            const notifiedBefore = { ...useInstallStore.getState().updatePrefs.notifiedUpdates };
            const checkSucceeded = await checkUpdates({ notify: true });
            let current = useInstallStore.getState();
            let waitedForExistingCheck = false;
            if (!checkSucceeded && current.checkingUpdates) {
              waitedForExistingCheck = true;
              for (let waited = 0; current.checkingUpdates && waited < 60_000; waited += 250) {
                await new Promise(resolve => setTimeout(resolve, 250));
                current = useInstallStore.getState();
              }
            }
            const scanSucceeded =
              checkSucceeded ||
              (waitedForExistingCheck &&
                !current.checkingUpdates &&
                current.lastUpdateCheckAt !== lastCheckAt &&
                !current.updatesError);

            if (scanSucceeded && !current.updatesError) {
              const notifyable = Object.values(current.updates).filter(
                item => resolveUpdateMode(current.updatePrefs, item.appId) === 'notify'
              );
              const newOnes = notifyable.filter(
                item => current.updatePrefs.notifiedUpdates[item.appId] !== item.availableVersion
              );
              const newlyHandled = notifyable.some(
                item =>
                  notifiedBefore[item.appId] !== item.availableVersion &&
                  current.updatePrefs.notifiedUpdates[item.appId] === item.availableVersion
              );
              // Newly detected versions are handled once by this reminder or
              // the background scanner, including the in-app toast.
              if (newOnes.length > 0) {
                let sent = false;
                if (beginUpdateNotification()) {
                  try {
                    const granted = await ensureNotificationPermission();
                    if (granted) {
                      await sendNotification({
                        title: `GetX: ${newOnes.length} app update${newOnes.length === 1 ? '' : 's'} available`,
                        body: `${newOnes.map(item => item.name).slice(0, 3).join(', ')}${newOnes.length > 3 ? '…' : ''} — open Updates to install.`,
                      });
                      sent = true;
                    }
                  } catch {
                    // Native notification delivery is best-effort.
                  } finally {
                    endUpdateNotification();
                  }
                }
                if (sent) {
                  const notified = { ...current.updatePrefs.notifiedUpdates };
                  for (const item of notifyable) notified[item.appId] = item.availableVersion;
                  await current.markUpdatesNotified(notified);
                  await current.recordUpdateNotify();
                }
                current.pushToast({
                  message: `${newOnes.length} app update${newOnes.length === 1 ? '' : 's'} available.`,
                  type: 'info',
                });
              } else if (notifyable.length > 0 && !newlyHandled && beginUpdateNotification()) {
                try {
                  const granted = await ensureNotificationPermission();
                  if (granted) {
                    await sendNotification({
                      title: `GetX: ${notifyable.length} app update${notifyable.length === 1 ? '' : 's'} available`,
                      body: 'Open Updates in GetX to install the latest versions.',
                    });
                  }
                } catch {
                  // Native notification delivery is best-effort.
                } finally {
                  endUpdateNotification();
                }
              }
              updated = { ...updated, lastUpdateNotifiedAt: nowSecs };
              changed = true;
            }
          }
        }

        // Do not treat a missing first-run timestamp as an overdue reminder.
        if (settings.lastSafetyNotifiedAt === null) {
          updated = { ...updated, lastSafetyNotifiedAt: nowSecs };
          changed = true;
        }

        // 2. Safety & hygiene audit reminder check
        if (settings.lastSafetyNotifiedAt !== null && settings.safetyReminder !== 'off') {
          const threshold =
            settings.safetyReminder === 'monthly' ? THIRTY_DAYS_SECS : SEVEN_DAYS_SECS;
          const elapsed = nowSecs - settings.lastSafetyNotifiedAt;

          if (elapsed >= threshold) {
            const report = await runSafetyAudit();
            if (report !== null) {
              if (report.unsignedCount > 0 || report.unused60dCount > 0) {
                const granted = await ensureNotificationPermission();
                if (granted) {
                  try {
                    await sendNotification({
                      title: `GetX Safety Audit: ${report.unsignedCount} unsigned app${report.unsignedCount === 1 ? '' : 's'}, ${report.unused60dCount} unused for 60+ days`,
                      body: 'Review your Safety & Hygiene report on the GetX Dashboard.',
                    });
                  } catch {
                    // Native notification delivery is best-effort.
                  }
                }
              }
              updated = { ...updated, lastSafetyNotifiedAt: nowSecs };
              changed = true;
            }
          }
        }

        if (changed) {
          await saveReminderSettings(updated);
        }
      } catch {
        // Ignore when running outside Tauri webview
      } finally {
        runningRef.current = false;
      }
    }

    const startupTimer = setTimeout(() => {
      void evaluateReminders();
    }, 3500);

    const interval = setInterval(() => {
      void evaluateReminders();
    }, 60 * 60 * 1000);

    return () => {
      clearTimeout(startupTimer);
      clearInterval(interval);
    };
  }, [checkUpdates, runSafetyAudit, saveReminderSettings, initialized, updatePrefsLoaded, onboardingCompleted]);

  useEffect(() => {
    let unlistenTray: (() => void) | null = null;
    listen<string>('tray-action', event => {
      if (event.payload === 'check_updates') {
        setActiveNav('updates');
        // User-initiated from the tray: bypass the staleness gate.
        void checkUpdates({ force: true, notify: true });
      } else if (event.payload === 'safety_scan') {
        setActiveNav('dashboard');
        void runSafetyAudit();
      }
    })
      .then(fn => {
        unlistenTray = fn;
      })
      .catch(() => {});

    return () => {
      if (unlistenTray) unlistenTray();
    };
  }, [checkUpdates, runSafetyAudit, setActiveNav]);
}
