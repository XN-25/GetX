import { useMemo, useState } from 'react';
import { AlertTriangle, Laptop, LayoutGrid, Link2, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useInstallStore } from '../store/installStore';
import AppIcon from '../components/AppIcon';
import BatchSummaryBanner from '../components/BatchSummaryBanner';

type FilterTab = 'all' | 'curated' | 'portable';

/** GetX itself must never be part of a batch uninstall. */
function isSelfApp(name: string, id: string): boolean {
  return /getx|apphub/i.test(name) || /getx|apphub/i.test(id);
}

export default function InstalledView() {
  const installedApps = useInstallStore(s => s.installedApps);
  const scanningInstalled = useInstallStore(s => s.scanningInstalled);
  const scanError = useInstallStore(s => s.scanError);
  const scanInstalledApps = useInstallStore(s => s.scanInstalledApps);
  const openApp = useInstallStore(s => s.openApp);
  const uninstallApp = useInstallStore(s => s.uninstallApp);
  const uninstallSelected = useInstallStore(s => s.uninstallSelected);
  const batchSummary = useInstallStore(s => s.batchSummary);
  const activeJob = useInstallStore(s => s.activeJob);
  const queueLength = useInstallStore(s => s.queue.length);
  const setPcCloneOpen = useInstallStore(s => s.setPcCloneOpen);
  const openImportModal = useInstallStore(s => s.openImportModal);
  const showSystem = useInstallStore(s => s.showSystemComponents);
  const setShowSystem = useInstallStore(s => s.setShowSystemComponents);
  const mergedCatalog = useInstallStore(s => s.mergedCatalog);
  const catalogById = useMemo(
    () => new Map(mergedCatalog.map(app => [app.id, app])),
    [mergedCatalog]
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');
  const [batchSelection, setBatchSelection] = useState<Set<string>>(new Set());
  const [confirmBatchOpen, setConfirmBatchOpen] = useState(false);

  // An install/update job (or any batch) is running: block batch uninstalls.
  const jobsBusy =
    activeJob !== null || queueLength > 0 || (batchSummary?.running ?? false);

  const allInstalled = useMemo(
    () =>
      Object.values(installedApps).sort((a, b) =>
        a.name.toLowerCase().localeCompare(b.name.toLowerCase())
      ),
    [installedApps]
  );

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allInstalled.filter(item => {
      // System components (runtimes, SDKs, drivers, KB updates) are hidden
      // behind the toggle but stay searchable when shown.
      if (item.isSystem && !showSystem) return false;
      if (filterTab === 'curated' && !item.isCurated) return false;
      if (filterTab === 'portable' && !item.isPortable) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [allInstalled, filterTab, query, showSystem]);

  // GetX itself and Local PC apps (no package-manager id to uninstall
  // through) can never be selected for batch uninstall.
  const batchCandidates = useMemo(
    () =>
      filteredList.filter(
        item => !isSelfApp(item.name, item.appId) && item.source !== 'Local PC'
      ),
    [filteredList]
  );
  const effectiveBatchSelection = useMemo(
    () => new Set([...batchSelection].filter(id => installedApps[id])),
    [batchSelection, installedApps]
  );
  const batchSelectedCount = effectiveBatchSelection.size;
  const allBatchSelected =
    batchCandidates.length > 0 && batchSelectedCount === batchCandidates.length;

  function toggleBatchSelected(appId: string) {
    setBatchSelection(prev => {
      const next = new Set(prev);
      if (next.has(appId)) {
        next.delete(appId);
      } else {
        next.add(appId);
      }
      return next;
    });
  }

  async function confirmBatchUninstall() {
    setConfirmBatchOpen(false);
    const items = allInstalled
      .filter(item => effectiveBatchSelection.has(item.appId))
      .map(item => ({ appId: item.appId, wingetId: item.id, name: item.name }));
    setBatchSelection(new Set());
    await uninstallSelected(items);
  }

  async function handleUninstall(appId: string, wingetId: string, name: string) {
    setBusyId(appId);
    setConfirmId(null);
    await uninstallApp(appId, wingetId, name);
    setBusyId(null);
  }

  async function handleOpen(appId: string, wingetId: string, name: string, catalogId: string | null) {
    setOpeningId(appId);
    try {
      // Prefer the catalog id so open_app can use the known launch exe /
      // App Paths entry; it falls back to name-based search otherwise.
      await openApp(catalogId ?? appId, wingetId, name);
    } finally {
      setOpeningId(null);
    }
  }

  return (
    <div
      className="scroll-container flex flex-col h-full overflow-y-auto px-8 pt-7 pb-10"
      style={{
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--scrollbar-color) transparent',
      }}
    >
      <div className="flex items-start justify-between gap-4 mb-5">
        <div>
          <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
            Installed
          </h1>
          <p className="text-muted text-sm">
            {allInstalled.length} app{allInstalled.length !== 1 ? 's' : ''} detected on this PC
          </p>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={() => openImportModal(null)}
            className="
              inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink transition duration-150
            "
          >
            <Link2 size={12} strokeWidth={2} />
            Import Link / .getx.json
          </button>

          <button
            onClick={() => setPcCloneOpen(true)}
            disabled={allInstalled.length === 0}
            className="
              inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold
              bg-accent text-ink hover:bg-blue-500 disabled:opacity-40
              transition duration-150
            "
          >
            <Laptop size={12} strokeWidth={2} />
            Clone PC Apps
          </button>

          {batchSelectedCount > 0 && (
            <button
              onClick={() => setConfirmBatchOpen(true)}
              disabled={jobsBusy}
              title={
                jobsBusy
                  ? 'Wait for running installs/updates to finish first'
                  : 'Uninstall the selected apps'
              }
              className="
                inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold
                bg-dangerAccent/20 text-dangerAccent border border-dangerAccent/30
                hover:bg-dangerAccent/30 disabled:opacity-40
                transition duration-150
              "
            >
              <Trash2 size={12} strokeWidth={2} />
              Uninstall selected ({batchSelectedCount})
            </button>
          )}

          <button
            onClick={() => void scanInstalledApps()}
            disabled={scanningInstalled}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink disabled:opacity-50
              transition duration-150
            "
          >
            <RefreshCw
              size={12}
              strokeWidth={2}
              className={scanningInstalled ? 'animate-spin-cw' : ''}
            />
            {scanningInstalled ? 'Scanning…' : 'Rescan'}
          </button>
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'curated', label: 'Curated' },
              { id: 'portable', label: 'Portable' },
            ] as const
          ).map(tab => {
            const active = filterTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setFilterTab(tab.id)}
                className={`h-7 px-3.5 rounded-full text-xs font-medium transition duration-150 ${
                  active
                    ? 'bg-ink text-canvas font-semibold'
                    : 'bg-overlay/[0.05] text-ink/55 hover:text-ink hover:bg-overlay/[0.1]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3">
          <label
            className="flex items-center gap-2 select-none cursor-pointer"
            title="Runtimes, SDKs, redistributables, MSIX system packages, drivers and KB updates"
          >
            <input
              type="checkbox"
              checked={showSystem}
              onChange={e => void setShowSystem(e.target.checked)}
              className="h-4 w-4 accent-accent cursor-pointer"
            />
            <span className="text-xs text-ink/50 whitespace-nowrap">
              Show system components
            </span>
          </label>

          <div className="relative w-60">
            <Search
              size={13}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/35 pointer-events-none"
            />
            <input
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Filter installed apps..."
              className="w-full h-8 pl-8 pr-3 rounded-full bg-overlay/[0.05] border border-overlay/[0.08] text-xs text-ink placeholder:text-ink/30 focus:outline-none focus:border-overlay/20"
            />
          </div>
        </div>
      </div>

      {/* Batch progress / summary */}
      {batchSummary && <BatchSummaryBanner />}

      {scanningInstalled && allInstalled.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 py-20 text-center">
          <div className="w-7 h-7 border-2 border-overlay/15 border-t-accent rounded-full animate-spin-cw mb-4" />
          <p className="text-sm text-ink/50">Scanning installed apps…</p>
        </div>
      ) : scanError && allInstalled.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 py-20 text-center">
          <div className="w-12 h-12 rounded-2xl bg-warning/10 border border-warning/25 flex items-center justify-center mb-4">
            <AlertTriangle size={22} strokeWidth={1.75} className="text-warning" />
          </div>
          <h2 className="text-lg font-semibold text-ink mb-1">Couldn&apos;t scan installed apps</h2>
          <p className="text-xs text-muted max-w-xs leading-relaxed mb-4">
            The installed-app scan failed: {scanError}
          </p>
          <button
            onClick={() => void scanInstalledApps()}
            disabled={scanningInstalled}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-accent text-ink hover:bg-blue-500 active:scale-95 disabled:opacity-50
              transition-all duration-150
            "
          >
            <RefreshCw size={12} strokeWidth={2} className={scanningInstalled ? 'animate-spin-cw' : ''} />
            Retry scan
          </button>
        </div>
      ) : filteredList.length === 0 ? (
        <div className="flex flex-col items-center justify-center flex-1 py-20 text-center select-none">
          <div className="w-12 h-12 rounded-2xl bg-overlay/[0.04] border border-overlay/[0.08] flex items-center justify-center mb-4">
            <LayoutGrid size={22} strokeWidth={1.75} className="text-ink/35" />
          </div>
          <h2 className="text-lg font-semibold text-ink mb-1">
            {allInstalled.length === 0 ? 'No apps detected' : 'No matching apps'}
          </h2>
          <p className="text-xs text-muted">
            {allInstalled.length === 0
              ? 'Install apps from Discover or Starter Packs to manage them here.'
              : 'Try clearing your filter or search query.'}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {/* Select-all row for batch uninstall */}
          {batchCandidates.length > 0 && (
            <label className="flex items-center gap-2.5 px-1 pb-1 select-none cursor-pointer w-fit">
              <input
                type="checkbox"
                checked={allBatchSelected}
                onChange={() =>
                  setBatchSelection(
                    allBatchSelected
                      ? new Set()
                      : new Set(batchCandidates.map(item => item.appId))
                  )
                }
                aria-label="Select all installed apps"
                className="h-4 w-4 accent-accent cursor-pointer"
              />
              <span className="text-xs text-ink/50">
                {allBatchSelected ? 'Deselect all' : 'Select all'}
              </span>
            </label>
          )}

          {filteredList.map(info => {
            const catalogApp = catalogById.get(info.catalogId ?? info.appId);
            const displayName = catalogApp?.name ?? info.name;
            const initial =
              catalogApp?.iconInitial ??
              (displayName
                .split(/\s+/)
                .slice(0, 2)
                .map(w => w[0]?.toUpperCase() ?? '')
                .join('') ||
                'AP');

            const isUninstalling = busyId === info.appId;
            const isConfirming = confirmId === info.appId;
            const isSelf = isSelfApp(info.name, info.appId);
            // Local PC rows have no package-manager id: winget uninstall
            // can't target them, so they get no uninstall action.
            const isLocalPc = info.source === 'Local PC';
            const inRunningBatch =
              (batchSummary?.running ?? false) &&
              batchSummary?.names[info.appId] !== undefined;
            const isBatchChecked =
              !isSelf && !isLocalPc && effectiveBatchSelection.has(info.appId);

            return (
              <div
                key={info.appId}
                className={`cv-row flex items-center gap-4 p-4 rounded-2xl bg-elevated border transition-colors ${
                  isBatchChecked ? 'border-dangerAccent/40' : 'border-overlay/[0.08]'
                }`}
              >
                {/* Every row reserves the checkbox column so icons and names
                    align, whether or not the row is selectable. */}
                {!isSelf && !isLocalPc ? (
                  <input
                    type="checkbox"
                    checked={isBatchChecked}
                    onChange={() => toggleBatchSelected(info.appId)}
                    disabled={inRunningBatch}
                    aria-label={`Select ${displayName} for uninstall`}
                    className="h-4 w-4 accent-accent cursor-pointer flex-shrink-0"
                  />
                ) : (
                  <span aria-hidden="true" className="h-4 w-4 flex-shrink-0" />
                )}

                <AppIcon
                  appId={info.appId}
                  appName={displayName}
                  simpleIconSlug={catalogApp?.simpleIconSlug ?? null}
                  accentColor={catalogApp?.accentColor ?? 'rgb(var(--icon-fallback))'}
                  initial={initial}
                  wingetId={catalogApp?.wingetId ?? info.id}
                  launchExe={catalogApp?.launchExe}
                  homepage={catalogApp?.homepage}
                  size={44}
                />

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-ink truncate">
                      {displayName}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-overlay/[0.06] text-ink/50 border border-overlay/[0.06] flex-shrink-0">
                      {info.isPortable
                        ? 'Portable'
                        : info.source === 'Local PC'
                          ? 'Local PC'
                          : info.source === 'msstore'
                            ? 'Store'
                            : 'WinGet'}
                    </span>
                  </div>
                  <p className="text-xs text-ink/45 mt-0.5 truncate">
                    {catalogApp ? catalogApp.tagline : <span className="font-mono">{info.id}</span>}
                    {' · '}
                    <span className="font-mono">v{info.installedVersion}</span>
                  </p>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => void handleOpen(info.appId, info.id, displayName, info.catalogId)}
                    disabled={isUninstalling || openingId === info.appId || inRunningBatch}
                    className="
                      h-8 px-4 rounded-full text-xs font-semibold
                      bg-success/15 text-success border border-success/30
                      hover:bg-success/25 active:scale-95 disabled:opacity-50
                      transition duration-150 inline-flex items-center gap-1.5
                    "
                  >
                    {openingId === info.appId && (
                      <span className="w-3 h-3 border-2 border-success/40 border-t-success rounded-full animate-spin-cw" />
                    )}
                    {openingId === info.appId ? 'Opening…' : 'Open'}
                  </button>

                  {isConfirming ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => void handleUninstall(info.appId, info.id, displayName)}
                        className="
                          h-8 px-3 rounded-full text-xs font-semibold
                          bg-dangerAccent/20 text-dangerAccent border border-dangerAccent/30
                          hover:bg-dangerAccent/30 transition duration-150
                        "
                      >
                        Confirm
                      </button>
                      <button
                        onClick={() => setConfirmId(null)}
                        className="h-8 px-2.5 rounded-full text-xs text-ink/50 hover:text-ink"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmId(info.appId)}
                      disabled={isUninstalling || inRunningBatch || isLocalPc}
                      title={
                        isLocalPc
                          ? 'Local PC app — no package-manager id to uninstall through'
                          : `Uninstall ${displayName}`
                      }
                      className="
                        h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5
                        text-ink/45 hover:text-dangerAccent hover:bg-dangerAccent/10
                        border border-transparent hover:border-dangerAccent/20
                        disabled:opacity-50 transition duration-150
                      "
                    >
                      <Trash2 size={13} strokeWidth={1.75} />
                      {isUninstalling ? 'Removing…' : 'Uninstall'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Batch uninstall confirmation dialog */}
      {confirmBatchOpen && batchSelectedCount > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
          onClick={() => setConfirmBatchOpen(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm batch uninstall"
            onClick={e => e.stopPropagation()}
            className="
              w-[440px] max-w-[90vw] max-h-[70vh] flex flex-col gap-3
              rounded-2xl bg-surface border border-overlay/[0.12] p-5
              shadow-2xl
            "
          >
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-dangerAccent/15 border border-dangerAccent/25 flex items-center justify-center flex-shrink-0">
                <AlertTriangle size={17} className="text-dangerAccent" strokeWidth={1.75} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-ink">Uninstall apps?</h2>
                <p className="text-[11px] text-muted">
                  This removes the apps and their data from this PC.
                </p>
              </div>
            </div>

            <div
              className="scroll-container flex flex-col gap-1.5 overflow-y-auto px-1 py-1 min-h-0"
              style={{
                scrollbarWidth: 'thin',
                scrollbarColor: 'var(--scrollbar-color) transparent',
              }}
            >
              {allInstalled
                .filter(item => effectiveBatchSelection.has(item.appId))
                .map(item => {
                  const catalogApp = catalogById.get(item.catalogId ?? item.appId);
                  return (
                    <div
                      key={item.appId}
                      className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-xl bg-overlay/[0.04] border border-overlay/[0.06]"
                    >
                      <span className="text-xs font-medium text-ink truncate">
                        {catalogApp?.name ?? item.name}
                      </span>
                      <span className="text-[10px] text-ink/45 flex-shrink-0 truncate max-w-[45%]">
                        {catalogApp?.publisher ?? item.source}
                      </span>
                    </div>
                  );
                })}
            </div>

            <p className="text-[11px] text-muted">
              Each app is uninstalled one after another; a failure will not
              stop the rest. You will see a summary when the batch finishes.
            </p>

            <div className="flex items-center justify-end gap-2 mt-1">
              <button
                onClick={() => setConfirmBatchOpen(false)}
                className="
                  h-8 px-4 rounded-full text-xs font-semibold
                  bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
                  hover:bg-overlay/[0.12] hover:text-ink transition-colors
                "
              >
                Cancel
              </button>
              <button
                onClick={() => void confirmBatchUninstall()}
                className="
                  h-8 px-4 rounded-full text-xs font-semibold
                  bg-dangerAccent/20 text-dangerAccent border border-dangerAccent/30
                  hover:bg-dangerAccent/30 active:scale-95 transition-all
                "
              >
                Uninstall {batchSelectedCount} app{batchSelectedCount !== 1 ? 's' : ''}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
