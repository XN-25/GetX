import { useEffect, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { useInstallStore } from '../store/installStore';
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
  sendNotification({
    title: 'GetX Reminders Active',
    body: 'You will receive native Windows notifications for app updates and weekly safety audits.',
  });
  return true;
}

export function useReminderScheduler() {
  const checkUpdates = useInstallStore(s => s.checkUpdates);
  const runSafetyAudit = useInstallStore(s => s.runSafetyAudit);
  const saveReminderSettings = useInstallStore(s => s.saveReminderSettings);
  const setActiveNav = useInstallStore(s => s.setActiveNav);

  const runningRef = useRef(false);

  useEffect(() => {
    async function evaluateReminders() {
      if (runningRef.current) return;
      runningRef.current = true;

      try {
        const settings = await invoke<ReminderSettings>('get_reminder_settings');
        const nowSecs = Math.floor(Date.now() / 1000);
        let updated = { ...settings };
        let changed = false;

        // 1. Update reminder check
        if (settings.updateReminder !== 'off') {
          const threshold =
            settings.updateReminder === 'weekly' ? SEVEN_DAYS_SECS : ONE_DAY_SECS;
          const elapsed = nowSecs - (settings.lastUpdateNotifiedAt ?? 0);

          if (elapsed >= threshold) {
            await checkUpdates();
            const updateCount = Object.keys(useInstallStore.getState().updates).length;
            if (updateCount > 0) {
              const granted = await ensureNotificationPermission();
              if (granted) {
                sendNotification({
                  title: `GetX: ${updateCount} app update${updateCount === 1 ? '' : 's'} available`,
                  body: 'Open Updates in GetX to install the latest versions.',
                });
              }
            }
            updated = { ...updated, lastUpdateNotifiedAt: nowSecs };
            changed = true;
          }
        }

        // 2. Safety & hygiene audit reminder check
        if (settings.safetyReminder !== 'off') {
          const threshold =
            settings.safetyReminder === 'monthly' ? THIRTY_DAYS_SECS : SEVEN_DAYS_SECS;
          const elapsed = nowSecs - (settings.lastSafetyNotifiedAt ?? 0);

          if (elapsed >= threshold) {
            const report = await runSafetyAudit();
            if (report && (report.unsignedCount > 0 || report.unused60dCount > 0)) {
              const granted = await ensureNotificationPermission();
              if (granted) {
                sendNotification({
                  title: `GetX Weekly Audit: ${report.unsignedCount} unsigned app${report.unsignedCount === 1 ? '' : 's'}, ${report.unused60dCount} unused for 60+ days`,
                  body: 'Review your Safety & Hygiene report on the GetX Dashboard.',
                });
              }
            }
            updated = { ...updated, lastSafetyNotifiedAt: nowSecs };
            changed = true;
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

    let unlistenTray: (() => void) | null = null;
    listen<string>('tray-action', event => {
      if (event.payload === 'check_updates') {
        setActiveNav('updates');
        // User-initiated from the tray: bypass the staleness gate.
        void checkUpdates({ force: true });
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
      clearTimeout(startupTimer);
      clearInterval(interval);
      if (unlistenTray) unlistenTray();
    };
  }, [checkUpdates, runSafetyAudit, saveReminderSettings, setActiveNav]);
}
