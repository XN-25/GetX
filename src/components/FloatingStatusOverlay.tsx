import { AnimatePresence, motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { buildCatalogItemFromWinget, useInstallStore } from '../store/installStore';
import type { CatalogApp } from '../types/catalog';
import AppIcon from './AppIcon';

export default function FloatingStatusOverlay() {
  const catalog = useInstallStore(s => s.mergedCatalog);
  const activeJob = useInstallStore(s => s.activeJob);
  const queueLen = useInstallStore(s => s.queue.length);
  const activePhase = useInstallStore(s =>
    s.activeJob ? s.phases[s.activeJob.appId] ?? 'downloading' : 'idle'
  );
  const activeProgress = useInstallStore(s =>
    s.activeJob ? s.progress[s.activeJob.appId] ?? 0 : 0
  );
  const wingetMeta = useInstallStore(s =>
    s.activeJob ? s.wingetMeta[s.activeJob.appId] : undefined
  );
  const toasts = useInstallStore(s => s.toasts);

  const setSelectedApp = useInstallStore(s => s.setSelectedApp);
  const setActiveNav = useInstallStore(s => s.setActiveNav);
  const cancelInstall = useInstallStore(s => s.cancelInstall);
  const dismissToast = useInstallStore(s => s.dismissToast);
  const startInstall = useInstallStore(s => s.startInstall);
  const startWingetInstall = useInstallStore(s => s.startWingetInstall);
  const upgradeApp = useInstallStore(s => s.upgradeApp);

  const activeCatalogApp: CatalogApp | null = activeJob
    ? catalog.find(a => a.id === activeJob.appId) ??
      wingetMeta ??
      buildCatalogItemFromWinget({
        id: activeJob.appId,
        name: activeJob.name ?? activeJob.appId,
        version: '',
        source: 'winget',
      })
    : null;

  const activeStageLabel =
    activePhase === 'verifying'
      ? 'Verifying…'
      : activePhase === 'installing'
        ? 'Installing…'
        : 'Downloading…';

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2.5 max-w-sm pointer-events-none">
      <AnimatePresence>
        {activeJob && activeCatalogApp && (
          <motion.div
            key={`active-${activeJob.appId}`}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            onClick={() => {
              setSelectedApp(activeCatalogApp);
              setActiveNav('discover');
            }}
            className="pointer-events-auto w-80 rounded-2xl p-3 bg-chip border border-overlay/[0.12] shadow-2xl cursor-pointer hover:border-overlay/[0.2] transition-colors"
          >
            <div className="flex items-center gap-3">
              <AppIcon
                appId={activeCatalogApp.id}
                appName={activeCatalogApp.name}
                simpleIconSlug={activeCatalogApp.simpleIconSlug}
                accentColor={activeCatalogApp.accentColor}
                initial={activeCatalogApp.iconInitial}
                wingetId={activeCatalogApp.wingetId}
                launchExe={activeCatalogApp.launchExe}
                size={34}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-ink truncate">
                    {activeCatalogApp.name}
                  </span>
                  {queueLen > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-overlay/10 text-ink/70 flex-shrink-0">
                      +{queueLen} queued
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between text-[11px] text-ink/50 mt-0.5">
                  <span>{activeStageLabel}</span>
                  <span className="font-mono">{activeProgress}%</span>
                </div>
              </div>
              <button
                onClick={e => {
                  e.stopPropagation();
                  void cancelInstall(activeJob.appId);
                }}
                aria-label="Cancel active installation"
                className="p-1.5 rounded-lg text-ink/40 hover:text-ink hover:bg-overlay/10 transition-colors"
              >
                <X size={14} />
              </button>
            </div>
            <div className="mt-2.5 h-1 w-full rounded-full bg-overlay/[0.08] overflow-hidden">
              <div
                className="h-full bg-accent rounded-full transition-all duration-150"
                style={{ width: `${Math.max(4, activeProgress)}%` }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {toasts.map(toast => {
          const isError = toast.type === 'error';
          return (
            <motion.div
              key={toast.id}
              initial={{ opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.96 }}
              transition={{ duration: 0.18 }}
              className={`pointer-events-auto w-80 flex items-start gap-2.5 px-3.5 py-3 rounded-2xl shadow-2xl border ${
                isError
                  ? 'border-dangerAccent/30 bg-danger'
                  : 'border-overlay/[0.1] bg-elevated'
              }`}
            >
              <span
                className={`mt-1 w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                  isError ? 'bg-dangerAccent' : 'bg-success'
                }`}
              />
              <div className="flex-1 min-w-0">
                {toast.appName && (
                  <p className="text-xs font-semibold text-ink truncate mb-0.5">
                    {toast.appName}
                  </p>
                )}
                <p className="text-xs text-ink/75 leading-relaxed">
                  {toast.message}
                </p>
                {isError && toast.appId && toast.retryKind && (
                  <button
                    onClick={() => {
                      dismissToast(toast.id);
                      if (toast.retryKind === 'winget_package') {
                        startWingetInstall(toast.appId!, toast.wingetName ?? toast.appId!, toast.wingetSource);
                      } else if (toast.retryKind === 'upgrade') {
                        const state = useInstallStore.getState();
                        const installed = state.installedApps[toast.appId!];
                        const app = state.mergedCatalog.find(item => item.id === toast.appId!);
                        const metadata = state.wingetMeta[toast.appId!];
                        const wingetId =
                          state.updates[toast.appId!]?.id ??
                          installed?.id ??
                          app?.wingetId ??
                          metadata?.wingetId;
                        upgradeApp(
                          toast.appId!,
                          wingetId,
                          toast.appName ?? installed?.name ?? app?.name ?? metadata?.name
                        );
                      } else {
                        startInstall(toast.appId!);
                      }
                    }}
                    className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-overlay/10 text-ink hover:bg-overlay/20 transition-colors"
                  >
                    <RotateCcw size={10} strokeWidth={2.2} />
                    Retry
                  </button>
                )}
              </div>
              <button
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
                className="text-ink/35 hover:text-ink transition-colors p-0.5"
              >
                <X size={13} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
