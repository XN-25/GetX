import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { create } from 'zustand';
import { useInstallStore } from './installStore';

export const OFFLINE_UPDATE_ERROR = 'Cannot check for updates: No internet connection';
let selfUpdateAvailableNotificationInFlight = false;

function isNetworkUnavailable(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /failed to fetch|network|offline|internet|connection|dns|timed out|request failed|error sending request|failed to connect|could not resolve|name resolution|no route to host/i.test(message);
}

/** Sends an OS notification; permission and platform failures are non-fatal. */
async function notifySelfUpdate(title: string, body: string): Promise<void> {
  try {
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === 'granted';
    if (granted) await sendNotification({ title, body });
  } catch {
    // Notifications are best-effort.
  }
}

async function notifySelfUpdateAvailable(version: string): Promise<void> {
  const key = 'getx:self-update-notified-version';
  if (selfUpdateAvailableNotificationInFlight) return;
  selfUpdateAvailableNotificationInFlight = true;
  try {
    if (localStorage.getItem(key) === version) return;
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === 'granted';
    if (!granted) return;
    await sendNotification({
      title: `GetX ${version} is available`,
      body: 'Open Updates or Settings to download and install.',
    });
    localStorage.setItem(key, version);
  } catch {
    // Storage may be unavailable in a restricted webview; keep the update usable.
  } finally {
    selfUpdateAvailableNotificationInFlight = false;
  }
}

async function isWindowBackgrounded(): Promise<boolean> {
  try {
    const window = getCurrentWindow();
    return !(await window.isVisible());
  } catch {
    return false;
  }
}

/**
 * Stage 4: GetX self-update via GitHub Releases.
 *
 * Rules (by design):
 *  - checks are silent; failures never crash or nag (offline, GitHub down,
 *    bad manifest all land in `error` and surface only as short toasts);
 *  - with the window open, download + install runs ONLY on an explicit user
 *    click, and the app relaunches only after the user confirms the restart;
 *  - with the window hidden (tray), the update installs and relaunches
 *    automatically, coming back up in the tray without popping the window.
 */

export type SelfUpdateStatus =
  | 'idle'
  | 'checking'
  | 'upToDate'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'error';

interface SelfUpdateState {
  status: SelfUpdateStatus;
  /** New version string from latest.json, when available. */
  version: string | null;
  /** Release notes (update.body), when provided. */
  notes: string | null;
  /** 0-100 while downloading, null otherwise. */
  progress: number | null;
  error: string | null;
  /** Set while a silent (startup) check is in flight — buttons may still run. */
  checking: boolean;
}

interface SelfUpdateStore extends SelfUpdateState {
  check: (opts?: { silent?: boolean }) => Promise<void>;
  downloadAndInstall: () => Promise<void>;
  restartNow: () => Promise<void>;
  /** Background path: install + relaunch without asking (window hidden). */
  autoInstallAndRelaunch: () => Promise<void>;
  dismiss: () => void;
  _update: Update | null;
}

export const useSelfUpdateStore = create<SelfUpdateStore>((set, get) => ({
  status: 'idle',
  version: null,
  notes: null,
  progress: null,
  error: null,
  checking: false,
  _update: null,

  check: async (opts) => {
    const silent = opts?.silent ?? false;
    const st = get();
    if (st.checking || st.status === 'downloading' || st.status === 'ready') return;
    // A silent background re-check must never clobber an update that is
    // already surfaced (or mid-flow): skip it entirely.
    if (silent && st.status === 'available') return;
    set({ checking: true, status: silent ? get().status : 'checking', error: null });
    try {
      const update = await check();
      if (update) {
        set({
          status: 'available',
          version: update.version,
          notes: update.body ?? null,
          progress: null,
          _update: update,
        });
        // Window hidden (tray/background): install and restart without
        // asking. Window open: banner + sidebar badge + an OS heads-up;
        // install stays click-gated.
        if (await isWindowBackgrounded()) {
          void get().autoInstallAndRelaunch();
        }
        void notifySelfUpdateAvailable(update.version);
      } else if (!silent) {
        set({ status: 'upToDate', version: null, notes: null, _update: null });
      } else {
        // Silent check with nothing new: stay idle, no UI noise.
        set({ status: get().status === 'available' ? 'available' : 'idle' });
      }
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
      const friendlyError = !silent && isNetworkUnavailable(err) ? OFFLINE_UPDATE_ERROR : msg;
      // Offline / GitHub unreachable / bad manifest: keep the app fully usable.
      // A silent failure preserves any update object already in hand.
      set({
        status: silent ? get().status : 'error',
        error: friendlyError,
        _update: silent ? get()._update : null,
      });
      if (!silent && friendlyError === OFFLINE_UPDATE_ERROR) {
        useInstallStore.getState().pushToast({ message: OFFLINE_UPDATE_ERROR, type: 'error' });
      }
      if (await isWindowBackgrounded()) {
        void notifySelfUpdate('GetX update check failed', msg);
      }
    } finally {
      set({ checking: false });
    }
  },

  downloadAndInstall: async () => {
    const update = get()._update;
    if (!update || get().status === 'downloading') return;
    set({ status: 'downloading', progress: null, error: null });
    try {
      let downloaded = 0;
      let contentLength = 0;
      await update.downloadAndInstall(event => {
        switch (event.event) {
          case 'Started':
            contentLength = event.data.contentLength ?? 0;
            set({ progress: contentLength ? 1 : null });
            break;
          case 'Progress': {
            downloaded += event.data.chunkLength;
            if (contentLength > 0) {
              set({ progress: Math.min(99, Math.round((downloaded / contentLength) * 100)) });
            }
            break;
          }
          case 'Finished':
            set({ progress: 100 });
            break;
        }
      });
      // On Windows the NSIS installer may replace the running app without
      // returning; if we are still here, wait for the user's confirmation
      // before relaunching.
      set({ status: 'ready', progress: 100 });
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
      set({ status: 'error', error: msg, progress: null });
      // If the window is hidden the in-app error banner won't be seen —
      // surface the failure as an OS notification instead.
      if (await isWindowBackgrounded()) {
        void notifySelfUpdate('GetX update failed', msg);
      }
    }
  },

  restartNow: async () => {
    // Only ever called from the explicit confirm button or the background
    // auto path (which arms set_silent_relaunch before installing).
    try {
      await relaunch();
    } catch (err) {
      const msg = typeof err === 'string' ? err : String(err);
      // Relaunch failed: never leave the tray-only marker armed, or the next
      // manual launch would pop up hidden.
      try {
        await invoke('set_silent_relaunch', { enabled: false });
      } catch {
        // Non-fatal.
      }
      set({ status: 'error', error: `Restart failed: ${msg}` });
    }
  },

  autoInstallAndRelaunch: async () => {
    if (get().status === 'downloading' || get().status === 'ready') return;
    // Arm the tray-only marker before installing: the NSIS installer may
    // replace the running process without returning, and the fresh instance
    // must come back in the tray, not with a popped-open window.
    try {
      await invoke('set_silent_relaunch', { enabled: true });
    } catch {
      // Non-fatal: worst case the next launch shows the window.
    }
    await get().downloadAndInstall();
    if (get().status === 'ready') {
      void notifySelfUpdate(
        `GetX ${get().version ?? ''} installed`,
        'Restarting to finish the update.'
      );
      await get().restartNow();
    } else {
      // Install failed (offline mid-download, bad manifest, …): unarm so a
      // manual launch still opens the window normally.
      try {
        await invoke('set_silent_relaunch', { enabled: false });
      } catch {
        // Non-fatal.
      }
    }
  },

  dismiss: () => {
    if (get().status !== 'downloading') {
      set({ status: 'idle', version: null, notes: null, progress: null, error: null, _update: null });
    }
  },
}));
