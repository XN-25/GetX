import { useEffect, useState } from 'react';
import { Bell, CloudDownload, Power, RefreshCw, Settings as SettingsIcon, Zap } from 'lucide-react';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import { useInstallStore } from '../store/installStore';
import { useSelfUpdateStore } from '../store/selfUpdateStore';
import type {
  ReminderSettings,
  SafetyReminderFrequency,
  ThemePreference,
  UpdateMode,
  UpdateReminderFrequency,
  UpdateSchedule,
} from '../types/catalog';

/** Shown before the persisted reminder settings load. */
const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  updateReminder: 'daily',
  safetyReminder: 'weekly',
  minimizeToTray: true,
  lastUpdateNotifiedAt: null,
  lastSafetyNotifiedAt: null,
};

const THEME_OPTIONS: Array<{ id: ThemePreference; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
];

const SCHEDULE_OPTIONS: Array<{ id: UpdateSchedule; label: string }> = [
  { id: 'manual', label: 'Manual only' },
  { id: 'onLaunch', label: 'On app launch' },
  { id: 'daily', label: 'Daily' },
  { id: 'weekly', label: 'Weekly' },
  { id: 'monthly', label: 'Monthly' },
];

const MODE_OPTIONS: Array<{ id: UpdateMode; label: string; hint: string }> = [
  {
    id: 'notify',
    label: 'Notify only',
    hint: 'Scans run on the schedule and you get a notification — nothing installs unless you click Update.',
  },
  {
    id: 'autoUpdate',
    label: 'Auto-update',
    hint: 'Updates install automatically in the background when a new version is detected, without asking.',
  },
  {
    id: 'never',
    label: 'Never update',
    hint: 'No automatic scans and no automatic updates. You can still update manually from the Updates tab.',
  },
];

export default function SettingsView() {
  const theme = useInstallStore(s => s.theme);
  const setTheme = useInstallStore(s => s.setTheme);
  const setOnboardingOpen = useInstallStore(s => s.setOnboardingOpen);
  const pushToast = useInstallStore(s => s.pushToast);
  const reminderSettings =
    useInstallStore(s => s.reminderSettings) ?? DEFAULT_REMINDER_SETTINGS;
  const saveReminderSettings = useInstallStore(s => s.saveReminderSettings);
  const updatePrefs = useInstallStore(s => s.updatePrefs);
  const setUpdateSchedule = useInstallStore(s => s.setUpdateSchedule);
  const setGlobalUpdateMode = useInstallStore(s => s.setGlobalUpdateMode);

  // One-time confirmation before enabling automatic installs.
  const [pendingAutoMode, setPendingAutoMode] = useState(false);

  // Real autostart state, read from the OS (Run key) on mount.
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    isEnabled()
      .then(value => {
        if (!cancelled) setAutostartEnabled(value);
      })
      .catch(() => {
        // Outside Tauri webview or permission missing: leave off.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleAutostartToggle(next: boolean) {
    if (autostartBusy) return;
    setAutostartBusy(true);
    try {
      if (next) {
        await enable();
      } else {
        await disable();
      }
      setAutostartEnabled(next);
    } catch (err) {
      pushToast({
        message: `Could not ${next ? 'enable' : 'disable'} launch on sign-in: ${
          typeof err === 'string' ? err : String(err)
        }`,
        type: 'error',
      });
    } finally {
      setAutostartBusy(false);
    }
  }

  // Catalog section: one row per source, each with its own status.
  const mergedCatalog = useInstallStore(s => s.mergedCatalog);
  const setCustomCatalogUrl = useInstallStore(s => s.setCustomCatalogUrl);
  const refreshCatalog = useInstallStore(s => s.refreshCatalog);
  const catalogRefreshing = useInstallStore(s => s.catalogRefreshing);
  const defaultCatalog = useInstallStore(s => s.defaultCatalog);
  const defaultCatalogLastRefreshed = useInstallStore(s => s.defaultCatalogLastRefreshed);
  const customCatalog = useInstallStore(s => s.customCatalog);
  const customCatalogUrl = useInstallStore(s => s.customCatalogUrl);
  const customCatalogLastRefreshed = useInstallStore(s => s.customCatalogLastRefreshed);

  // Draft bound to the custom URL input; persisted on blur / Enter.
  const [urlDraft, setUrlDraft] = useState(customCatalogUrl);
  const [urlDirty, setUrlDirty] = useState(false);
  useEffect(() => {
    if (!urlDirty) setUrlDraft(customCatalogUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customCatalogUrl]);

  async function applyCatalogUrl() {
    if (!urlDirty) return;
    await setCustomCatalogUrl(urlDraft);
    setUrlDirty(false);
  }

  const builtinCount = mergedCatalog.filter(
    app => !app.source || app.source === 'curated' || app.source === 'built-in'
  ).length;
  const refreshedLabel = (ts: number | null) =>
    ts ? new Date(ts).toLocaleString() : 'Not fetched yet';

  function handleModeClick(mode: UpdateMode) {
    if (mode === 'autoUpdate' && updatePrefs.defaultMode !== 'autoUpdate') {
      setPendingAutoMode(true);
    } else {
      setPendingAutoMode(false);
      void setGlobalUpdateMode(mode);
    }
  }

  const activeModeHint =
    MODE_OPTIONS.find(m => m.id === updatePrefs.defaultMode)?.hint ?? '';

  return (
    <div
      className="scroll-container flex flex-col h-full overflow-y-auto px-8 pt-7 pb-10"
      style={{
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--scrollbar-color) transparent',
      }}
    >
      <div className="mb-6">
        <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
          Settings
        </h1>
        <p className="text-muted text-sm">
          Appearance and application preferences.
        </p>
      </div>

      {/* Theme */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center gap-2 mb-4">
          <SettingsIcon size={15} className="text-ink/[0.6]" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Theme</h2>
        </div>

        <div className="flex items-center gap-1.5">
          {THEME_OPTIONS.map(option => (
            <button
              key={option.id}
              onClick={() => void setTheme(option.id)}
              aria-pressed={theme === option.id}
              className={`h-8 px-4 rounded-full text-xs font-medium transition duration-150 ${
                theme === option.id
                  ? 'bg-ink text-canvas font-semibold'
                  : 'bg-overlay/[0.05] text-ink/[0.55] hover:text-ink hover:bg-overlay/[0.1]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted mt-3">
          System follows the Windows app mode and updates automatically.
        </p>
      </div>

      {/* Updates: schedule + global default mode */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center gap-2 mb-4">
          <RefreshCw size={15} className="text-ink/[0.6]" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Updates</h2>
        </div>

        <p className="text-xs text-muted mb-4">
          How often GetX looks for new versions, and what happens when it finds
          one. Nothing ever installs automatically unless you choose
          Auto-update here or per app.
        </p>

        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink/45 mb-2">
          Scan schedule
        </h3>
        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          {SCHEDULE_OPTIONS.map(option => (
            <button
              key={option.id}
              onClick={() => void setUpdateSchedule(option.id)}
              aria-pressed={updatePrefs.schedule === option.id}
              title={
                option.id === 'manual'
                  ? 'Only check when you click "Check now"'
                  : option.id === 'onLaunch'
                    ? 'Check once every time the app starts'
                    : `Check automatically ${option.id === 'daily' ? 'once a day' : option.id === 'weekly' ? 'once a week' : 'once a month'}, including after the app was closed`
              }
              className={`h-8 px-4 rounded-full text-xs font-medium transition duration-150 ${
                updatePrefs.schedule === option.id
                  ? 'bg-ink text-canvas font-semibold'
                  : 'bg-overlay/[0.05] text-ink/[0.55] hover:text-ink hover:bg-overlay/[0.1]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>

        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink/45 mb-2">
          Default update mode
        </h3>
        <div className="flex flex-wrap items-center gap-1.5 mb-3">
          {MODE_OPTIONS.map(option => {
            const active = updatePrefs.defaultMode === option.id;
            return (
              <button
                key={option.id}
                onClick={() => handleModeClick(option.id)}
                aria-pressed={active}
                title={option.hint}
                className={`h-8 px-4 rounded-full text-xs font-medium transition duration-150 inline-flex items-center gap-1.5 ${
                  active
                    ? option.id === 'autoUpdate'
                      ? 'bg-accent text-ink font-semibold'
                      : 'bg-ink text-canvas font-semibold'
                    : option.id === 'autoUpdate'
                      ? 'bg-overlay/[0.05] text-accent hover:text-ink hover:bg-overlay/[0.1]'
                      : 'bg-overlay/[0.05] text-ink/[0.55] hover:text-ink hover:bg-overlay/[0.1]'
                }`}
              >
                {option.id === 'autoUpdate' && <Zap size={11} strokeWidth={2.25} />}
                {option.label}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] text-muted">{activeModeHint}</p>

        {pendingAutoMode && (
          <div className="mt-3 p-3 rounded-xl bg-warning/10 border border-warning/25">
            <p className="text-xs text-ink/80 font-medium mb-1">
              Turn on automatic updates?
            </p>
            <p className="text-[11px] text-muted mb-3">
              GetX will install new versions of apps set to Auto-update without
              asking each time. Individual apps can keep their own mode in the
              Updates tab or on the app page.
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setPendingAutoMode(false);
                  void setGlobalUpdateMode('autoUpdate');
                  pushToast({
                    message: 'Auto-update enabled — updates will install automatically.',
                    type: 'info',
                  });
                }}
                className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
              >
                Enable auto-update
              </button>
              <button
                onClick={() => setPendingAutoMode(false)}
                className="h-8 px-4 rounded-full text-xs font-medium bg-overlay/[0.06] text-ink/70 border border-overlay/[0.1] hover:text-ink transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Startup: launch on sign-in */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center gap-2 mb-4">
          <Power size={15} className="text-ink/[0.6]" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Startup</h2>
        </div>

        <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
          <span className="min-w-0">
            <span className="block text-xs font-medium text-ink">
              Launch GetX when I sign in
            </span>
            <span className="block text-[11px] text-muted mt-0.5">
              Starts quietly in the system tray; scheduled update checks keep
              running from there.
            </span>
          </span>
          <input
            type="checkbox"
            checked={autostartEnabled}
            disabled={autostartBusy}
            onChange={e => void handleAutostartToggle(e.target.checked)}
            className="h-4 w-4 accent-accent cursor-pointer flex-shrink-0"
          />
        </label>
      </div>

      {/* Notifications & tray: reminder frequencies + close-to-tray behavior */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center gap-2 mb-4">
          <Bell size={15} className="text-ink/[0.6]" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Notifications &amp; tray</h2>
        </div>

        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink/45 mb-2">
          Update reminders
        </h3>
        <div className="flex items-center gap-1.5 mb-4">
          {(['daily', 'weekly', 'off'] as UpdateReminderFrequency[]).map(freq => (
            <button
              key={freq}
              onClick={() =>
                void saveReminderSettings({ ...reminderSettings, updateReminder: freq })
              }
              aria-pressed={reminderSettings.updateReminder === freq}
              className={`h-8 px-4 rounded-full text-xs font-medium capitalize transition duration-150 ${
                reminderSettings.updateReminder === freq
                  ? 'bg-ink text-canvas font-semibold'
                  : 'bg-overlay/[0.05] text-ink/[0.55] hover:text-ink hover:bg-overlay/[0.1]'
              }`}
            >
              {freq}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted mb-4">
          Notify when desktop updates are available.
        </p>

        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink/45 mb-2">
          Safety &amp; cleanup reminders
        </h3>
        <div className="flex items-center gap-1.5 mb-4">
          {(['weekly', 'monthly', 'off'] as SafetyReminderFrequency[]).map(freq => (
            <button
              key={freq}
              onClick={() =>
                void saveReminderSettings({ ...reminderSettings, safetyReminder: freq })
              }
              aria-pressed={reminderSettings.safetyReminder === freq}
              className={`h-8 px-4 rounded-full text-xs font-medium capitalize transition duration-150 ${
                reminderSettings.safetyReminder === freq
                  ? 'bg-ink text-canvas font-semibold'
                  : 'bg-overlay/[0.05] text-ink/[0.55] hover:text-ink hover:bg-overlay/[0.1]'
              }`}
            >
              {freq}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted mb-4">
          Audit unsigned &amp; 60d+ unused apps.
        </p>

        <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
          <span className="min-w-0">
            <span className="block text-xs font-medium text-ink">
              Minimize to tray on close
            </span>
            <span className="block text-[11px] text-muted mt-0.5">
              Keep GetX running quietly in the system tray for reminders. When
              off, closing the window quits the app.
            </span>
          </span>
          <input
            type="checkbox"
            checked={reminderSettings.minimizeToTray}
            onChange={e =>
              void saveReminderSettings({
                ...reminderSettings,
                minimizeToTray: e.target.checked,
              })
            }
            aria-label="Minimize to tray on close"
            className="h-4 w-4 accent-accent cursor-pointer flex-shrink-0"
          />
        </label>
      </div>

      {/* Catalog: built-in + default hosted + custom sources */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <CloudDownload size={15} className="text-ink/[0.6]" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">Catalog</h2>
          </div>
          <button
            type="button"
            onClick={() => void refreshCatalog()}
            disabled={catalogRefreshing}
            title="Download and merge every enabled remote catalog now"
            className="
              h-8 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink disabled:opacity-40
              transition-all duration-150 flex-shrink-0
            "
          >
            <RefreshCw
              size={12}
              strokeWidth={2}
              className={catalogRefreshing ? 'animate-spin-cw' : ''}
            />
            {catalogRefreshing ? 'Refreshing…' : 'Refresh catalog'}
          </button>
        </div>

        <p className="text-xs text-muted mb-4">
          Apps are merged from the sources below — earlier ones win when two
          offer the same app. If a remote source fails to load, its cached apps
          (or none) are used and the app keeps working from the built-in
          catalog. Generated apps install only through WinGet.
        </p>

        {/* Built-in source */}
        <div className="flex items-center justify-between gap-4 px-3.5 py-3 rounded-xl bg-inset border border-overlay/[0.08] mb-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-ink">Built-in</div>
            <div className="text-[11px] text-muted mt-0.5">
              {builtinCount} app{builtinCount !== 1 ? 's' : ''} · bundled with GetX
            </div>
          </div>
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-overlay/[0.06] text-ink/50 border border-overlay/[0.08] flex-shrink-0">
            Always on
          </span>
        </div>

        {/* Default hosted source (always on — no toggle) */}
        <div className="flex items-center justify-between gap-4 px-3.5 py-3 rounded-xl bg-inset border border-overlay/[0.08] mb-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-ink">Default catalog</div>
            <div className="text-[11px] text-muted mt-0.5 truncate">
              {`${defaultCatalog.length} app${defaultCatalog.length !== 1 ? 's' : ''} · refreshed ${refreshedLabel(defaultCatalogLastRefreshed)}`}
            </div>
          </div>
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-overlay/[0.06] text-ink/50 border border-overlay/[0.08] flex-shrink-0">
            Always on
          </span>
        </div>

        {/* Custom source */}
        <div className="px-3.5 py-3 rounded-xl bg-inset border border-overlay/[0.08]">
          <div className="flex items-center justify-between gap-3 mb-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-ink">Custom catalog</div>
              <div className="text-[11px] text-muted mt-0.5">
                {customCatalogUrl
                  ? `${customCatalog.length} app${customCatalog.length !== 1 ? 's' : ''} · refreshed ${refreshedLabel(customCatalogLastRefreshed)}`
                  : 'No URL set'}
              </div>
            </div>
            {customCatalogUrl && (
              <button
                type="button"
                onClick={() => {
                  setUrlDraft('');
                  setUrlDirty(false);
                  void setCustomCatalogUrl('');
                }}
                title="Remove the custom catalog URL and its apps"
                className="
                  h-7 px-3 rounded-full text-[11px] font-medium flex-shrink-0
                  text-ink/50 hover:text-dangerAccent hover:bg-dangerAccent/10
                  border border-transparent hover:border-dangerAccent/20 transition-colors
                "
              >
                Remove
              </button>
            )}
          </div>
          <input
            type="text"
            value={urlDraft}
            onChange={e => {
              setUrlDraft(e.target.value);
              setUrlDirty(true);
            }}
            onBlur={() => void applyCatalogUrl()}
            onKeyDown={e => {
              if (e.key === 'Enter') void applyCatalogUrl();
            }}
            placeholder="https://example.com/catalog.generated.json"
            className="w-full h-9 px-3 rounded-xl bg-surface border border-overlay/[0.08] font-mono text-xs text-ink placeholder:text-ink/25 focus:outline-none focus:border-accent"
          />
        </div>

        <p className="text-[11px] text-muted mt-3">
          <span className="font-semibold text-ink/80">{mergedCatalog.length} apps loaded</span>{' '}
          (built-in {builtinCount} · default {defaultCatalog.length} ·
          custom {customCatalog.length}).
        </p>
      </div>

      {/* Onboarding */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <h2 className="text-sm font-semibold text-ink mb-1">Getting started</h2>
        <p className="text-xs text-muted mb-3">
          Replay the walkthrough of GetX basics.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOnboardingOpen(true)}
            title="Opens the onboarding guide from step 1"
            className="h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/[0.8] border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
          >
            Replay guide
          </button>
        </div>
      </div>

      {/* GetX self-update (Stage 4) */}
      <SelfUpdateCard />
    </div>
  );
}

/** Manual "Check for GetX updates" card; the available-update UI itself lives
 *  in the Updates view. Silent startup checks never surface here. */
function SelfUpdateCard() {
  const status = useSelfUpdateStore(s => s.status);
  const version = useSelfUpdateStore(s => s.version);
  const notes = useSelfUpdateStore(s => s.notes);
  const error = useSelfUpdateStore(s => s.error);
  const checking = useSelfUpdateStore(s => s.checking);
  const progress = useSelfUpdateStore(s => s.progress);
  const check = useSelfUpdateStore(s => s.check);
  const downloadAndInstall = useSelfUpdateStore(s => s.downloadAndInstall);
  const restartNow = useSelfUpdateStore(s => s.restartNow);
  const dismiss = useSelfUpdateStore(s => s.dismiss);
  const pushToast = useInstallStore(s => s.pushToast);

  async function handleCheck() {
    await check({});
    const s = useSelfUpdateStore.getState();
    if (s.status === 'upToDate') {
      pushToast({ message: 'GetX is up to date.', type: 'info' });
    } else if (s.status === 'available') {
      pushToast({
        message: `GetX ${s.version} is available — see the Updates tab.`,
        type: 'info',
      });
    } else if (s.status === 'error') {
      pushToast({ message: `Update check failed: ${s.error ?? 'unknown error'}`, type: 'error' });
    }
  }

  const statusLabel =
    status === 'available'
      ? `Update available: GetX ${version ?? ''}`
      : status === 'upToDate'
        ? 'You are on the latest version.'
        : status === 'error'
          ? `Last check failed: ${error ?? 'unknown error'}`
          : status === 'downloading'
            ? 'Downloading update…'
            : status === 'ready'
              ? 'Update downloaded — restart to apply.'
              : 'Checked automatically on startup.';

  return (
    <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08]">
      <h2 className="text-sm font-semibold text-ink mb-1">GetX updates</h2>
      <p className="text-xs text-muted mb-3">{statusLabel}</p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handleCheck()}
          disabled={checking || status === 'downloading' || status === 'ready'}
          className="h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/[0.8] border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors disabled:opacity-50"
        >
          {checking
            ? 'Checking…'
            : status === 'ready'
              ? 'Restart ready in Updates'
              : 'Check for GetX updates'}
        </button>
        {status === 'available' && (
          <button
            type="button"
            onClick={() => void downloadAndInstall()}
            className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
          >
            Download and install
          </button>
        )}
        {status === 'ready' && (
          <button
            type="button"
            onClick={() => void restartNow()}
            className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
          >
            Restart now
          </button>
        )}
        {status === 'downloading' && (
          <span className="text-xs font-mono text-ink/50">
            {progress !== null ? `${progress}%` : 'Preparing…'}
          </span>
        )}
      </div>
      {['available', 'downloading', 'ready', 'error'].includes(status) && (
        <div className="mt-4 pt-3 border-t border-overlay/[0.08]">
          {version && <p className="text-xs font-semibold text-ink mb-1">GetX {version}</p>}
          {notes && status !== 'error' && (
            <p className="text-xs text-muted leading-relaxed mb-3 whitespace-pre-line break-words">
              {notes.length > 360 ? `${notes.slice(0, 360).trimEnd()}…` : notes}
            </p>
          )}
          {status === 'downloading' && (
            <div className="h-1.5 rounded-full bg-overlay/[0.08] overflow-hidden mb-3" role="progressbar" aria-label="GetX update download progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ?? 0}>
              <div className="h-full rounded-full bg-accent transition-all duration-200" style={{ width: `${progress ?? 5}%` }} />
            </div>
          )}
          {status === 'error' && (
            <p className="text-xs text-dangerAccent leading-relaxed break-words mb-3">{error ?? 'The GetX update failed.'}</p>
          )}
          <div className="flex items-center gap-2">
            {status === 'available' && (
              <button type="button" onClick={() => void downloadAndInstall()} className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-accent/90 active:scale-95 transition-all">Download and install</button>
            )}
            {status === 'ready' && (
              <button type="button" onClick={() => void restartNow()} className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-accent/90 active:scale-95 transition-all">Restart now</button>
            )}
            {status === 'error' && (
              <button type="button" onClick={() => {
                const update = useSelfUpdateStore.getState()._update;
                if (update) void downloadAndInstall();
                else void handleCheck();
              }} disabled={checking} className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-accent/90 disabled:opacity-50">{checking ? 'Checking…' : 'Retry'}</button>
            )}
            {status !== 'downloading' && (
              <button type="button" onClick={dismiss} className="h-8 px-3 rounded-full text-xs font-medium text-ink/60 hover:text-ink hover:bg-overlay/[0.06]">Dismiss</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
