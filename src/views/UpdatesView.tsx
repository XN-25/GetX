import { useEffect } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, RefreshCw } from 'lucide-react';
import catalogData from '../data/catalog.json';
import { useInstallStore } from '../store/installStore';
import type { CatalogApp } from '../types/catalog';
import AppIcon from '../components/AppIcon';

const catalog = catalogData as CatalogApp[];

export default function UpdatesView() {
  const updates = useInstallStore(s => s.updates);
  const checkingUpdates = useInstallStore(s => s.checkingUpdates);
  const updatesError = useInstallStore(s => s.updatesError);
  const phases = useInstallStore(s => s.phases);
  const progress = useInstallStore(s => s.progress);
  const activeJob = useInstallStore(s => s.activeJob);
  const queueLength = useInstallStore(s => s.queue.length);
  const checkUpdates = useInstallStore(s => s.checkUpdates);
  const upgradeApp = useInstallStore(s => s.upgradeApp);
  const updateAll = useInstallStore(s => s.updateAll);
  const cancelInstall = useInstallStore(s => s.cancelInstall);

  useEffect(() => {
    // Automatic check on tab mount — gated by the 5-minute staleness window
    // in the store so navigating between tabs doesn't re-run winget each time.
    void checkUpdates();
  }, [checkUpdates]);

  const updateList = Object.values(updates);
  // A batch (or any queued install) is already running: block "Update All"
  // so a second click can't enqueue duplicate upgrade jobs.
  const batchRunning = activeJob !== null || queueLength > 0;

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
            onClick={() => void checkUpdates({ force: true })}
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

          {updateList.length > 0 && (
            <button
              onClick={updateAll}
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
          <h2 className="text-lg font-semibold text-ink mb-1">Couldn&apos;t check for updates</h2>
          <p className="text-xs text-muted max-w-xs leading-relaxed mb-4">
            The WinGet update scan failed: {updatesError}
          </p>
          <button
            onClick={() => void checkUpdates({ force: true })}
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
                The last update scan failed ({updatesError}) — this list may be out of date.
              </p>
              <button
                onClick={() => void checkUpdates({ force: true })}
                disabled={checkingUpdates}
                className="h-7 px-3.5 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink disabled:opacity-50 transition-colors flex-shrink-0"
              >
                Retry
              </button>
            </div>
          )}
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

            return (
              <div
                key={item.appId}
                className="cv-row flex items-center gap-4 p-4 rounded-2xl bg-elevated border border-overlay/[0.08]"
              >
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
