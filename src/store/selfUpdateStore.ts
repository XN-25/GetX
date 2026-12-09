import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { create } from 'zustand';

/**
 * Stage 4: GetX self-update via GitHub Releases.
 *
 * Rules (by design):
 *  - checks are silent; failures never crash or nag (offline, GitHub down,
 *    bad manifest all land in `error` and surface only as short toasts);
 *  - download + install runs ONLY on an explicit user click;
 *  - the app relaunches only after the user confirms the restart prompt.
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
    if (get().checking || get().status === 'downloading' || get().status === 'ready') return;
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
      } else if (!silent) {
        set({ status: 'upToDate', version: null, notes: null, _update: null });
      } else {
        // Silent check with nothing new: stay idle, no UI noise.
        set({ status: get().status === 'available' ? 'available' : 'idle' });
      }
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
      // Offline / GitHub unreachable / bad manifest: keep the app fully usable.
      set({ status: silent ? get().status : 'error', error: msg, _update: null });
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
    }
  },

  restartNow: async () => {
    // Only ever called from the explicit confirm button.
    try {
      await relaunch();
    } catch (err) {
      const msg = typeof err === 'string' ? err : String(err);
      set({ status: 'error', error: `Restart failed: ${msg}` });
    }
  },

  dismiss: () => {
    if (get().status !== 'downloading') {
      set({ status: 'idle', version: null, notes: null, progress: null, error: null });
    }
  },
}));
