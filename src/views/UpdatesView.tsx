import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, RefreshCw, Sparkles, Zap } from 'lucide-react';
import { UPDATE_MODE_LABELS, resolveUpdateMode, useInstallStore } from '../store/installStore';
import { OFFLINE_UPDATE_ERROR, useSelfUpdateStore } from '../store/selfUpdateStore';
import type { UpdateMode } from '../types/catalog';
import AppIcon from '../components/AppIcon';
import BatchSummaryBanner from '../components/BatchSummaryBanner';

export default function UpdatesView() {
  const catalog = useInstallStore(s => s.mergedCatalog);
  const updates = useInstallStore(s => s.updates);
  const checkingUpdates = useInstallStore(s => s.checkingUpdates);
  const updatesError = useInstallStore(s => s.updatesError);
  const phases = useInstallStore(s => s.phases);
  const progress = useInstallStore(s => s.progress);
  const activeJob = useInstallStore(s => s.activeJob);
  const queueLength = useInstallStore(s => s.queue.length);
  const batchSummary = useInstallStore(s => s.batchSummary);
  const updatePrefs = useInstallStore(s => s.updatePrefs);
  const checkUpdates = useInstallStore(s => s.checkUpdates);
  const upgradeApp = useInstallStore(s => s.upgradeApp);
  const updateSelected = useInstallStore(s => s.updateSelected);
  const setAppUpdateMode = useInstallStore(s => s.setAppUpdateMode);
  const cancelInstall = useInstallStore(s => s.cancelInstall);

  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    // Automatic check on tab mount — gated by the 5-minute staleness window
    // in the store so navigating between tabs doesn't re-run winget each time.
    void checkUpdates();
  }, [checkUpdates]);

  const updateList = Object.values(updates);
  // A batch (or any queued install) is already running: block "Update All" /
  // "Update selected" so a second click can't enqueue duplicate upgrade jobs.
  const batchRunning =
    activeJob !== null || queueLength > 0 || (batchSummary?.running ?? false);

  // Drop selections that no longer correspond to a pending update.
  const effectiveSelected = useMemo(
    () => new Set([...selected].filter(id => id in updates)),
    [selected, updates]
  );
  const selectedCount = effectiveSelected.size;
  const allSelected = updateList.length > 0 && selectedCount === updateList.length;

  function toggleSelected(appId: string) {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(appId)) {
        next.delete(appId);
      } else {
        next.add(appId);
      }
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(updateList.map(i => i.appId)));
  }

  function updateCheckedApps() {
    const items = updateList
      .filter(item => effectiveSelected.has(item.appId))
      .map(item => ({ appId: item.appId, wingetId: item.id, name: item.name }));
    updateSelected(items);
    setSelected(new Set());
  }

  return (
    <div
      className="scroll-container flex flex-col h-full overflow-y-auto px-8 pt-7 pb-10"
      style={{
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--scrollbar-color) transparent',
      }}
    >
      <div className="flex items-start justify-between gap-4 mb-7">
        <div>
          <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
            Updates
          </h1>
          <p className="text-muted text-sm">
            Available upgrades for desktop apps detected via WinGet.
          </p>
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            onClick={() => void checkUpdates({ force: true, notify: true })}
            disabled={checkingUpdates}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink disabled:opacity-50
              transition-all duration-150
            "
          >
            <RefreshCw
              size={12}
              strokeWidth={2}
              className={checkingUpdates ? 'animate-spin-cw' : ''}
            />
            {checkingUpdates ? 'Checking…' : 'Check Now'}
          </button>

          {selectedCount > 0 && (
            <button
              onClick={updateCheckedApps}
              disabled={batchRunning || checkingUpdates}
              title="Update the selected apps one after another"
              className="
                h-8 px-4 rounded-full text-xs font-semibold
                bg-accent text-ink hover:bg-blue-500 active:scale-95
                disabled:opacity-50 disabled:cursor-not-allowed
                transition-all duration-150
              "
            >
              Update selected ({selectedCount})
            </button>
          )}

          {updateList.length > 0 && (
            <button
              onClick={() => {
                updateSelected(
                  updateList.map(item => ({
                    appId: item.appId,
                    wingetId: item.id,
                    name: item.name,
                  }))
                );
                setSelected(new Set());
              }}
              disabled={batchRunning || checkingUpdates}
              className="
                h-8 px-4 rounded-full text-xs font-semibold
                bg-accent text-ink hover:bg-blue-500 active:scale-95
                disabled:opacity-50 disabled:cursor-not-allowed
                transition-all duration-150
              "
            >
              Update All ({updateList.length})
            </button>
          )}
        </div>
      </div>

      {/* Stage 4: GetX self-update banner — rendered above the WinGet state
          blocks so it stays visible even when the app list is empty,
          checking, or errored. Renders null when inactive. */}
      <SelfUpdateBanner />

      {checkingUpdates && updateList.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 py-20 text-center">
          <div className="w-7 h-7 border-2 border-overlay/15 border-t-accent rounded-full animate-spin-cw mb-4" />
          <p className="text-sm text-ink/50">Checking WinGet for available updates…</p>
        </div>
      ) : updatesError && updateList.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 py-20 text-center">
          <div className="w-12 h-12 rounded-2xl bg-warning/10 border border-warning/25 flex items-center justify-center mb-4">
            <AlertTriangle size={22} strokeWidth={1.75} className="text-warning" />
          </div>
          <h2 className="text-lg font-semibold text-ink mb-1">
            {updatesError === OFFLINE_UPDATE_ERROR ? 'Cannot check for updates' : 'Couldn’t check for updates'}
          </h2>
          <p className="text-xs text-muted max-w-xs leading-relaxed mb-4">
            {updatesError === OFFLINE_UPDATE_ERROR ? OFFLINE_UPDATE_ERROR : `The WinGet update scan failed: ${updatesError}`}
          </p>
          <button
            onClick={() => void checkUpdates({ force: true, notify: true })}
            disabled={checkingUpdates}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-accent text-ink hover:bg-blue-500 active:scale-95 disabled:opacity-50
              transition-all duration-150
            "
          >
            <RefreshCw size={12} strokeWidth={2} className={checkingUpdates ? 'animate-spin-cw' : ''} />
            Retry check
          </button>
        </div>
      ) : updateList.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 py-20 text-center select-none">
          <div className="w-12 h-12 rounded-2xl bg-success/10 border border-success/20 flex items-center justify-center mb-4">
            <CheckCircle2 size={22} strokeWidth={1.75} className="text-success" />
          </div>
          <h2 className="text-lg font-semibold text-ink mb-1">All apps are up to date</h2>
          <p className="text-xs text-muted">
            No pending updates were found for your desktop apps.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {updatesError && (
            <div className="flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-warning/10 border border-warning/25">
              <AlertTriangle size={14} className="text-warning flex-shrink-0" />
              <p className="text-xs text-ink/75 flex-1">
                {updatesError === OFFLINE_UPDATE_ERROR
                  ? `${OFFLINE_UPDATE_ERROR} — this list may be out of date.`
                  : `The last update scan failed (${updatesError}) — this list may be out of date.`}
              </p>
              <button
                onClick={() => void checkUpdates({ force: true, notify: true })}
                disabled={checkingUpdates}
                className="h-7 px-3.5 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink disabled:opacity-50 transition-colors flex-shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          <BatchSummaryBanner />

          {/* Select-all row */}
          <label className="flex items-center gap-2.5 px-1 pb-1 select-none cursor-pointer w-fit">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              aria-label="Select all updates"
              className="h-4 w-4 accent-accent cursor-pointer"
            />
            <span className="text-xs text-ink/50">
              {allSelected ? 'Deselect all' : 'Select all'}
            </span>
          </label>

          {updateList.map(item => {
            const catalogApp = catalog.find(a => a.id === item.appId);
            const displayName = catalogApp?.name ?? item.name;
            const initial =
              catalogApp?.iconInitial ??
              (displayName
                .split(/\s+/)
                .slice(0, 2)
                .map(w => w[0]?.toUpperCase() ?? '')
                .join('') ||
                'UP');

            const phase = phases[item.appId] ?? 'idle';
            const pct = progress[item.appId] ?? 0;
            const isWorking =
              phase === 'downloading' ||
              phase === 'verifying' ||
              phase === 'installing';

            const resolvedMode = resolveUpdateMode(updatePrefs, item.appId);
            const hasOverride = updatePrefs.perApp[item.appId] !== undefined;
            const isSelected = effectiveSelected.has(item.appId);

            return (
              <div
                key={item.appId}
                className={`cv-row flex items-center gap-4 p-4 rounded-2xl bg-elevated border transition-colors ${
                  isSelected
                    ? 'border-accent/40'
                    : 'border-overlay/[0.08]'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isSelected}
                  onChange={() => toggleSelected(item.appId)}
                  disabled={isWorking || phase === 'queued'}
                  aria-label={`Select ${displayName} for update`}
                  className="h-4 w-4 accent-accent cursor-pointer flex-shrink-0"
                />

                <AppIcon
                  appId={item.appId}
                  appName={displayName}
                  simpleIconSlug={catalogApp?.simpleIconSlug ?? null}
                  accentColor={catalogApp?.accentColor ?? 'rgb(var(--icon-fallback))'}
                  initial={initial}
                  wingetId={catalogApp?.wingetId ?? item.id}
                  launchExe={catalogApp?.launchExe}
                  homepage={catalogApp?.homepage}
                  size={44}
                />

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-ink truncate">
                      {displayName}
                    </h3>
                    {resolvedMode === 'autoUpdate' && (
                      <span
                        title="This app updates automatically when a new version is detected"
                        className="
                          inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold
                          bg-accent/15 text-accent border border-accent/30 flex-shrink-0
                        "
                      >
                        <Zap size={9} strokeWidth={2.5} />
                        Auto
                      </span>
                    )}
                    {!catalogApp && (
                      <span className="text-[10px] font-mono text-ink/35 truncate">
                        {item.id}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 mt-1 text-xs font-mono">
                    <span className="text-ink/45">{item.installedVersion}</span>
                    <ArrowRight size={11} className="text-ink/30" />
                    <span className="text-accent font-medium">
                      {item.availableVersion}
                    </span>
                  </div>
                </div>

                {/* Per-app update mode override */}
                <select
                  value={hasOverride ? updatePrefs.perApp[item.appId] : 'global'}
                  onChange={e => {
                    const v = e.target.value;
                    void setAppUpdateMode(
                      item.appId,
                      v === 'global' ? null : (v as UpdateMode)
                    );
                  }}
                  title={`Update mode: ${UPDATE_MODE_LABELS[resolvedMode]}`}
                  aria-label={`Update mode for ${displayName}`}
                  className="
                    h-8 pl-2.5 pr-6 rounded-full text-xs font-medium
                    bg-surface text-ink/70 border border-overlay/[0.1]
                    hover:border-overlay/20 cursor-pointer flex-shrink-0
                    focus:outline-none
                  "
                >
                  <option value="global">
                    Use global ({UPDATE_MODE_LABELS[updatePrefs.defaultMode]})
                  </option>
                  <option value="notify">{UPDATE_MODE_LABELS.notify}</option>
                  <option value="autoUpdate">{UPDATE_MODE_LABELS.autoUpdate}</option>
                  <option value="never">{UPDATE_MODE_LABELS.never}</option>
                </select>

                {phase === 'queued' ? (
                  <button
                    onClick={() => void cancelInstall(item.appId)}
                    className="h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/60 border border-overlay/[0.1] hover:text-ink"
                  >
                    Queued
                  </button>
                ) : isWorking ? (
                  <button
                    onClick={() => void cancelInstall(item.appId)}
                    className="h-8 px-4 rounded-full text-xs font-semibold bg-accent/15 text-accent border border-accent/30"
                  >
                    Updating {pct}%
                  </button>
                ) : (
                  <button
                    onClick={() => upgradeApp(item.appId, item.id, displayName)}
                    className="
                      h-8 px-4 rounded-full text-xs font-semibold
                      bg-accent text-ink hover:bg-blue-500 active:scale-95
                      transition-all duration-150
                    "
                  >
                    Update
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Stage 4: GetX self-update banner. Shown only when a new version exists
 *  (silent startup check or the Settings button found one). Downloading and
 *  restarting both require explicit clicks — the app is never force-updated. */
function SelfUpdateBanner() {
  const status = useSelfUpdateStore(s => s.status);
  const version = useSelfUpdateStore(s => s.version);
  const notes = useSelfUpdateStore(s => s.notes);
  const progress = useSelfUpdateStore(s => s.progress);
  const error = useSelfUpdateStore(s => s.error);
  const check = useSelfUpdateStore(s => s.check);
  const downloadAndInstall = useSelfUpdateStore(s => s.downloadAndInstall);
  const restartNow = useSelfUpdateStore(s => s.restartNow);
  const dismiss = useSelfUpdateStore(s => s.dismiss);

  if (
    status !== 'available' &&
    status !== 'downloading' &&
    status !== 'ready' &&
    status !== 'error'
  ) {
    return null;
  }

  // Failed check/download: surface the reason instead of silently vanishing.
  // Retry re-attempts the install when the update object is still in hand,
  // otherwise it re-runs the check.
  if (status === 'error') {
    return (
      <div className="mb-2.5 px-4 py-3.5 rounded-2xl bg-dangerAccent/[0.07] border border-dangerAccent/25">
        <div className="flex items-start gap-3">
          <AlertTriangle
            size={15}
            className="text-dangerAccent flex-shrink-0 mt-0.5"
            strokeWidth={1.75}
          />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-ink">
              {error === OFFLINE_UPDATE_ERROR ? 'Cannot check for updates' : 'GetX update failed'}
            </div>
            <p className="text-xs text-ink/60 mt-1 leading-relaxed break-words">
              {error ?? 'Unknown error.'}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={dismiss}
              className="h-7 px-3.5 rounded-full text-xs font-medium bg-overlay/[0.06] text-ink/70 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
            >
              Dismiss
            </button>
            <button
              type="button"
              onClick={() => {
                const s = useSelfUpdateStore.getState();
                if (s._update) void s.downloadAndInstall();
                else void s.check({ silent: false });
              }}
              className="h-7 px-3.5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-2.5 px-4 py-3.5 rounded-2xl bg-accent/[0.07] border border-accent/25">
      <div className="flex items-start gap-3">
        <Sparkles size={15} className="text-accent flex-shrink-0 mt-0.5" strokeWidth={1.75} />
        <div className="flex-1 min-w-0">
          <div className="text-sm font-semibold text-ink">
            {status === 'ready'
              ? `GetX ${version} downloaded — restart to finish installing`
              : status === 'downloading'
                ? `Downloading GetX ${version}…`
                : `GetX ${version} is available`}
          </div>
          {notes && (
            <p className="text-xs text-ink/60 mt-1 leading-relaxed whitespace-pre-line line-clamp-4">
              {notes}
            </p>
          )}
          {status === 'downloading' && (
            <div className="mt-2 h-1.5 w-full max-w-sm rounded-full bg-overlay/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-accent transition-all"
                style={{ width: `${progress ?? 5}%` }}
              />
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          {status === 'available' && (
            <>
              <button
                type="button"
                onClick={dismiss}
                className="h-7 px-3.5 rounded-full text-xs font-medium bg-overlay/[0.06] text-ink/70 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => void downloadAndInstall()}
                className="h-7 px-3.5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
              >
                Download and install
              </button>
            </>
          )}
          {status === 'ready' && (
            <button
              type="button"
              onClick={() => void restartNow()}
              className="h-7 px-3.5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
            >
              Restart now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
