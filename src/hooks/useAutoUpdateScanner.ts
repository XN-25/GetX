import { useEffect, useRef } from 'react';
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { resolveUpdateMode, useInstallStore, type BatchSummary } from '../store/installStore';
import type { AppUpdateInfo } from '../types/catalog';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SEVEN_DAYS_MS = 7 * ONE_DAY_MS;
const THIRTY_DAYS_MS = 30 * ONE_DAY_MS;
/** How often the running app re-checks whether a daily/weekly scan is overdue. */
const TICK_MS = 10 * 60 * 1000;
/** Maximum auto-update attempts per app version: initial try + one retry. */
const MAX_AUTO_ATTEMPTS_PER_VERSION = 2;

async function ensureNotificationPermission(): Promise<boolean> {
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

async function isWindowBackgrounded(): Promise<boolean> {
  try {
    const window = getCurrentWindow();
    const [visible, focused] = await Promise.all([window.isVisible(), window.isFocused()]);
    return !visible || !focused;
  } catch {
    return false;
  }
}

function autoUpdateAllowed(
  attempts: Record<string, { version: string; attempts: number }>,
  appId: string,
  version: string
): boolean {
  const entry = attempts[appId];
  if (!entry || entry.version !== version) return true;
  return entry.attempts < MAX_AUTO_ATTEMPTS_PER_VERSION;
}

/**
 * Stage 2 background update scanner.
 *
 * Runs inside the webview, so it keeps ticking while the window is hidden to
 * the tray as long as the process is alive. Scheduling is driven by the
 * persisted `lastAutoScanAt` stamp: a daily/weekly/monthly scan that came due
 * while the app was closed runs on the next launch or on the next overdue tick.
 *
 * Safety rules:
 *  - manual schedule => never scans;
 *  - scans only when the install/update queue is idle;
 *  - never installs unless an app's resolved mode is autoUpdate;
 *  - failed auto-updates retry at most once per detected version;
 *  - notifications fire once per (app, version) pair, never repeated.
 */
export function useAutoUpdateScanner() {
  const initialized = useInstallStore(s => s.initialized);
  const updatePrefsLoaded = useInstallStore(s => s.updatePrefsLoaded);
  const batchSummary = useInstallStore(s => s.batchSummary);

  const scanningRef = useRef(false);
  const lastNotifiedBatch = useRef<BatchSummary | null>(null);

  async function runScheduledScan(reason: 'open' | 'tick') {
    const store = useInstallStore.getState();
    if (scanningRef.current) return;
    if (!store.isQueueIdle()) return;
    if (store.batchSummary?.running) return;

    const prefs = store.updatePrefs;
    // "Manual only" promises no automatic checks at all — honored.
    if (prefs.schedule === 'manual') return;

    const now = Date.now();
    // onLaunch scans once per app launch; interval schedules scan only when
    // their due time has elapsed, whether the app just opened or is ticking.
    if (prefs.schedule === 'onLaunch') {
      if (reason === 'tick') return;
    } else {
      const threshold =
        prefs.schedule === 'daily'
          ? ONE_DAY_MS
          : prefs.schedule === 'weekly'
            ? SEVEN_DAYS_MS
            : THIRTY_DAYS_MS;
      const elapsed = now - (prefs.lastAutoScanAt ?? 0);
      if (prefs.lastAutoScanAt !== null && elapsed < threshold) return;
    }

    // Notifications follow the schedule too: on-launch scans check every
    // boot, but the "N updates available" toast/notification only fires once
    // per interval (at most daily) so boots stay quiet in between.
    scanningRef.current = true;
    try {
      let scanned = await store.checkUpdates({ force: true });
      // A reminder or manual check can already own the WinGet request. Wait
      // for that scan to publish its results instead of dropping this launch
      // notification opportunity (onLaunch has no later tick retry).
      if (!scanned && useInstallStore.getState().checkingUpdates) {
        for (let waited = 0; waited < 60_000; waited += 250) {
          await new Promise(resolve => setTimeout(resolve, 250));
          const current = useInstallStore.getState();
          if (!current.checkingUpdates) {
            scanned = !current.updatesError;
            break;
          }
        }
      }
      if (!scanned) return;
      const after = useInstallStore.getState();
      if (after.updatesError) {
        // Scan failed: leave lastAutoScanAt untouched so the next tick retries
        // instead of waiting a full interval.
        return;
      }

      const updateList = Object.values(after.updates);
      const notificationPrefs = after.updatePrefs;
      const notifyInterval =
        notificationPrefs.schedule === 'weekly'
          ? SEVEN_DAYS_MS
          : notificationPrefs.schedule === 'monthly'
            ? THIRTY_DAYS_MS
            : ONE_DAY_MS;
      const notifyDue = now - (notificationPrefs.lastNotifyAt ?? 0) >= notifyInterval;
      // Resolved mode decides what happens with each update: notify shows a
      // notification, autoUpdate installs, "never" (manual) gets nothing.
      const modeOf = (item: AppUpdateInfo) => resolveUpdateMode(after.updatePrefs, item.appId);

      // 1. Notify once per new (appId, version) pair, and at most once per
      //    schedule interval — only for apps whose resolved mode is "notify".
      const newOnes = updateList.filter(
        item =>
          modeOf(item) === 'notify' &&
          notificationPrefs.notifiedUpdates[item.appId] !== item.availableVersion
      );
      if (newOnes.length > 0 && notifyDue) {
        const notified: Record<string, string> = {};
        for (const item of updateList) {
          if (modeOf(item) === 'notify') notified[item.appId] = item.availableVersion;
        }
        // Reserve these versions before requesting permission so the reminder
        // hook cannot race this scan and emit a duplicate notification.
        await after.markUpdatesNotified(notified);
        await after.recordUpdateNotify();
        const granted = await ensureNotificationPermission();
        if (granted) {
          try {
            await sendNotification({
              title: `GetX: ${newOnes.length} app update${newOnes.length === 1 ? '' : 's'} available`,
              body: `${newOnes.map(i => i.name).slice(0, 3).join(', ')}${newOnes.length > 3 ? '…' : ''} — open Updates to install.`,
            });
          } catch {
            // Notification delivery is best-effort.
          }
        }
        after.pushToast({
          message: `${newOnes.length} app update${newOnes.length === 1 ? '' : 's'} available.`,
          type: 'info',
        });
      }

      // 2. Mark only the updates covered by a notification as notified, and
      //    prune stale entries. "Never update" apps are not recorded, so
      //    switching them to Notify later surfaces the pending version
      //    instead of silently suppressing it. Auto-updated apps are tracked
      //    separately via autoUpdateAttempts; notifiedUpdates does not gate
      //    auto-updating. When the throttle skipped the notification, the
      //    versions stay unmarked so the due scan still surfaces them.
      const notified: Record<string, string> = notifyDue
        ? {}
        : { ...notificationPrefs.notifiedUpdates };
      if (notifyDue) {
        for (const item of updateList) {
          const mode = modeOf(item);
          if (mode === 'notify') {
            notified[item.appId] = item.availableVersion;
          }
        }
      }

      // 3. Auto-update only apps whose resolved mode is autoUpdate, and only
      //    versions that have not already exhausted their retry budget.
      const candidates: AppUpdateInfo[] = updateList.filter(item => {
        if (resolveUpdateMode(after.updatePrefs, item.appId) !== 'autoUpdate') return false;
        return autoUpdateAllowed(after.updatePrefs.autoUpdateAttempts, item.appId, item.availableVersion);
      });

      const versions: Record<string, string> = {};
      for (const item of candidates) {
        versions[item.appId] = item.availableVersion;
      }

      await after.markUpdatesNotified(notified);
      await after.recordAutoScan();

      if (candidates.length > 0) {
        // enqueueAutoUpdates re-checks that the queue is still idle and never
        // runs while another batch is active; if it defers, the next tick
        // retries (notifiedUpdates does not gate auto-updating).
        useInstallStore.getState().enqueueAutoUpdates(
          candidates.map(item => ({
            appId: item.appId,
            wingetId: item.id,
            name: item.name,
          })),
          versions
        );
      }
    } catch {
      // Ignore: a later tick retries.
    } finally {
      scanningRef.current = false;
    }
  }

  // Scan on every app open + overdue re-checks while running (also while
  // hidden to tray).
  useEffect(() => {
    if (!initialized || !updatePrefsLoaded) return;

    const timer = setTimeout(() => {
      void runScheduledScan('open');
    }, 4000);
    const interval = setInterval(() => {
      void runScheduledScan('tick');
    }, TICK_MS);

    return () => {
      clearTimeout(timer);
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, updatePrefsLoaded]);

  // One summary notification per auto batch; a manual batch only notifies
  // when it failed while the window was in the background.
  useEffect(() => {
    if (!batchSummary || batchSummary.running) return;
    const summary = batchSummary as BatchSummary;
    if (!summary.auto && summary.failed.length === 0) return;
    if (lastNotifiedBatch.current === summary) return;
    lastNotifiedBatch.current = summary;

    const parts: string[] = [];
    if (summary.succeeded.length > 0) {
      parts.push(`${summary.succeeded.length} app${summary.succeeded.length === 1 ? '' : 's'} updated`);
    }
    if (summary.failed.length > 0) {
      parts.push(`${summary.failed.length} failed`);
    }
    if (parts.length === 0) return;

    void (async () => {
      if (!summary.auto && !(await isWindowBackgrounded())) return;
      const granted = await ensureNotificationPermission();
      if (granted) {
        try {
          sendNotification({
            title: 'GetX auto-update finished',
            body: parts.join(', ') + '.',
          });
        } catch {
          // Notification delivery is best-effort.
        }
      }
    })().catch(() => {
      // Permission and platform errors never affect completed update work.
    });
  }, [batchSummary]);
}
