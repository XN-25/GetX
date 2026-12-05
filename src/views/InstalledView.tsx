import { useMemo, useState } from 'react';
import { AlertTriangle, Laptop, LayoutGrid, Link2, RefreshCw, Search, Trash2 } from 'lucide-react';
import catalogData from '../data/catalog.json';
import { useInstallStore } from '../store/installStore';
import type { CatalogApp } from '../types/catalog';
import AppIcon from '../components/AppIcon';

const catalog = catalogData as CatalogApp[];
const catalogById = new Map(catalog.map(app => [app.id, app]));

type FilterTab = 'all' | 'curated' | 'portable';

export default function InstalledView() {
  const installedApps = useInstallStore(s => s.installedApps);
  const scanningInstalled = useInstallStore(s => s.scanningInstalled);
  const scanError = useInstallStore(s => s.scanError);
  const scanInstalledApps = useInstallStore(s => s.scanInstalledApps);
  const openApp = useInstallStore(s => s.openApp);
  const uninstallApp = useInstallStore(s => s.uninstallApp);
  const setPcCloneOpen = useInstallStore(s => s.setPcCloneOpen);
  const openImportModal = useInstallStore(s => s.openImportModal);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');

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
      if (filterTab === 'curated' && !item.isCurated) return false;
      if (filterTab === 'portable' && !item.isPortable) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [allInstalled, filterTab, query]);

  async function handleUninstall(appId: string, wingetId: string, name: string) {
    setBusyId(appId);
    setConfirmId(null);
    await uninstallApp(appId, wingetId, name);
    setBusyId(null);
  }

  async function handleOpen(appId: string, wingetId: string, name: string) {
    setOpeningId(appId);
    try {
      await openApp(appId, wingetId, name);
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
          {filteredList.map(info => {
            const catalogApp = catalogById.get(info.appId);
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

            return (
              <div
                key={info.appId}
                className="cv-row flex items-center gap-4 p-4 rounded-2xl bg-elevated border border-overlay/[0.08]"
              >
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
                      {info.isPortable ? 'Portable' : 'WinGet'}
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
                    onClick={() => void handleOpen(info.appId, info.id, displayName)}
                    disabled={isUninstalling || openingId === info.appId}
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
                      disabled={isUninstalling}
                      title={`Uninstall ${displayName}`}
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
    </div>
  );
}
