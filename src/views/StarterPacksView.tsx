import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Link2, Plus, Search, Share2, Trash2, X } from 'lucide-react';
import catalogData from '../data/catalog.json';
import { STARTER_PACKS } from '../data/packs';
import { useInstallStore } from '../store/installStore';
import type { CatalogApp, WingetSearchResult } from '../types/catalog';
import type { CustomPack, ShareAppRef } from '../utils/shareCodec';
import { getPackInstallState, isAppInstalled } from '../utils/installState';
import AppIcon from '../components/AppIcon';
import GetButton from '../components/GetButton';

const catalog = catalogData as CatalogApp[];
const CUSTOM_PACKS_KEY = 'getx_custom_packs';

function loadCustomPacks(): CustomPack[] {
  try {
    const raw = localStorage.getItem(CUSTOM_PACKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomPacks(packs: CustomPack[]) {
  try {
    localStorage.setItem(CUSTOM_PACKS_KEY, JSON.stringify(packs));
  } catch {
    // Ignore storage quota errors
  }
}

export default function StarterPacksView() {
  const phases = useInstallStore(s => s.phases);
  const installedApps = useInstallStore(s => s.installedApps);
  const enqueuePack = useInstallStore(s => s.enqueuePack);
  const startInstall = useInstallStore(s => s.startInstall);
  const startWingetInstall = useInstallStore(s => s.startWingetInstall);
  const openShareModal = useInstallStore(s => s.openShareModal);
  const openImportModal = useInstallStore(s => s.openImportModal);

  const [customPacks, setCustomPacks] = useState<CustomPack[]>(() => loadCustomPacks());
  const [builderOpen, setBuilderOpen] = useState(false);
  const [newPackName, setNewPackName] = useState('');
  const [pickedApps, setPickedApps] = useState<Record<string, ShareAppRef>>({});
  const [pickerTab, setPickerTab] = useState<'curated' | 'installed' | 'winget'>('curated');
  const [pickerQuery, setPickerQuery] = useState('');
  const [wingetResults, setWingetResults] = useState<WingetSearchResult[]>([]);
  const [searchingWinget, setSearchingWinget] = useState(false);
  const [wingetSearchError, setWingetSearchError] = useState<string | null>(null);
  const [wingetRetryNonce, setWingetRetryNonce] = useState(0);

  const curatedPool = useMemo(
    () =>
      catalog.map(app => ({
        key: app.id,
        ref: {
          id: app.wingetId ?? app.id,
          name: app.name,
          catalogId: app.id,
        } as ShareAppRef,
      })),
    []
  );

  const installedPool = useMemo(
    () =>
      Object.values(installedApps)
        .filter(inst => {
          const appId = inst.appId.toLowerCase();
          const id = inst.id.toLowerCase();
          return (
            !appId.startsWith('local:') &&
            !id.startsWith('local:') &&
            id !== 'local pc' &&
            inst.name.toLowerCase() !== 'local pc'
          );
        })
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
        .map(inst => ({
          key: inst.appId,
          ref: {
            id: inst.id,
            name: inst.name,
            ...(inst.isCurated ? { catalogId: inst.appId } : {}),
          } as ShareAppRef,
        })),
    [installedApps]
  );

  useEffect(() => {
    if (!builderOpen || pickerTab !== 'winget') return;
    const trimmed = pickerQuery.trim();
    if (trimmed.length < 2) {
      setWingetResults([]);
      setSearchingWinget(false);
      setWingetSearchError(null);
      return;
    }

    let cancelled = false;
    setSearchingWinget(true);
    setWingetSearchError(null);
    const timer = setTimeout(() => {
      invoke<WingetSearchResult[]>('search_winget', { query: trimmed })
        .then(results => {
          if (!cancelled) setWingetResults(results);
        })
        .catch(err => {
          // Distinguish "no results" from "the source failed" so the picker
          // never shows a misleading empty state.
          if (!cancelled) {
            setWingetSearchError(typeof err === 'string' ? err : String(err));
          }
        })
        .finally(() => {
          if (!cancelled) setSearchingWinget(false);
        });
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [builderOpen, pickerTab, pickerQuery, wingetRetryNonce]);

  function triggerImmediateWingetSearch() {
    const trimmed = pickerQuery.trim();
    if (trimmed.length < 2) return;
    setSearchingWinget(true);
    setWingetSearchError(null);
    invoke<WingetSearchResult[]>('search_winget', { query: trimmed })
      .then(results => setWingetResults(results))
      .catch(err =>
        setWingetSearchError(typeof err === 'string' ? err : String(err))
      )
      .finally(() => setSearchingWinget(false));
  }

  function togglePicked(key: string, ref: ShareAppRef) {
    setPickedApps(prev => {
      const next = { ...prev };
      if (next[key]) {
        delete next[key];
      } else {
        next[key] = ref;
      }
      return next;
    });
  }

  function handleCreateCustomPack() {
    const refs = Object.values(pickedApps);
    if (refs.length === 0) return;

    const nextPack: CustomPack = {
      id: `custom-${Date.now()}`,
      name: newPackName.trim() || 'My Custom Pack',
      createdAt: new Date().toISOString(),
      apps: refs,
    };

    const updated = [nextPack, ...customPacks];
    setCustomPacks(updated);
    saveCustomPacks(updated);
    setBuilderOpen(false);
    setNewPackName('');
    setPickedApps({});
  }

  function handleDeleteCustomPack(id: string) {
    const updated = customPacks.filter(p => p.id !== id);
    setCustomPacks(updated);
    saveCustomPacks(updated);
  }

  function handleInstallCustomPack(pack: CustomPack) {
    for (const ref of pack.apps) {
      if (ref.catalogId) {
        startInstall(ref.catalogId);
      } else {
        startWingetInstall(ref.id, ref.name);
      }
    }
  }

  return (
    <div
      className="flex flex-col h-full overflow-y-auto px-8 pt-7 pb-10"
      style={{
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--scrollbar-color) transparent',
      }}
    >
      <div className="flex items-start justify-between gap-4 mb-7">
        <div>
          <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
            Starter Packs
          </h1>
          <p className="text-muted text-sm">
            Curated and custom bundles installed sequentially with one click.
          </p>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            onClick={() => openImportModal(null)}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink transition-all duration-150
            "
          >
            <Link2 size={12} strokeWidth={2} />
            Import Link / .getx.json
          </button>

          <button
            onClick={() => setBuilderOpen(true)}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all duration-150
            "
          >
            <Plus size={13} strokeWidth={2.2} />
            New Custom Pack
          </button>
        </div>
      </div>

      {/* My Custom Packs */}
      {customPacks.length > 0 && (
        <div className="mb-8">
          <h2 className="text-base font-bold text-ink tracking-tight mb-3">
            My Custom Packs
          </h2>
          <div className="flex flex-col gap-4">
            {customPacks.map(pack => (
              <section
                key={pack.id}
                className="rounded-[20px] p-5 border border-overlay/[0.08] bg-surface"
              >
                <div className="flex items-start justify-between gap-4 mb-4">
                  <div>
                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink/40">
                      CUSTOM PACK · {pack.apps.length} app{pack.apps.length !== 1 ? 's' : ''}
                    </span>
                    <h3 className="text-lg font-bold text-ink tracking-tight mt-0.5">
                      {pack.name}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openShareModal(pack.name, pack.apps)}
                      className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-all"
                    >
                      <Share2 size={12} />
                      Share Pack
                    </button>

                    <button
                      onClick={() => handleInstallCustomPack(pack)}
                      className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
                    >
                      Install All
                    </button>

                    <button
                      onClick={() => handleDeleteCustomPack(pack.id)}
                      title="Delete custom pack"
                      className="p-1.5 rounded-full text-ink/35 hover:text-dangerAccent hover:bg-dangerAccent/10 transition-colors"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {pack.apps.map(ref => (
                    <span
                      key={ref.id}
                      className="px-3 py-1.5 rounded-full text-xs font-medium bg-inset border border-overlay/[0.08] text-ink/80"
                    >
                      {ref.name}
                    </span>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {/* Curated Starter Packs */}
      <div className="flex flex-col gap-5">
        {STARTER_PACKS.map(pack => {
          const packApps = pack.appIds
            .map(id => catalog.find(a => a.id === id))
            .filter(Boolean) as CatalogApp[];

          const { installedCount, allDone, anyActive } = getPackInstallState(
            pack.appIds,
            installedApps,
            phases
          );

          const shareRefs: ShareAppRef[] = packApps.map(a => ({
            id: a.wingetId ?? a.id,
            name: a.name,
            catalogId: a.id,
          }));

          return (
            <section
              key={pack.id}
              className="relative overflow-hidden rounded-[20px] p-6 border border-overlay/[0.08] shadow-[inset_0_1px_0_0_var(--hairline-top-soft)]"
              style={{
                background: 'var(--pack-card-gradient)',
              }}
            >
              <div
                className="absolute inset-0 pointer-events-none"
                style={{ background: pack.ambientGlow, opacity: 'var(--pack-glow-opacity)' }}
              />

              <div className="relative z-10 flex items-start justify-between gap-4 mb-5">
                <div>
                  <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink/40">
                    {pack.kicker} · {installedCount} of {packApps.length} installed
                  </span>
                  <h2 className="text-xl font-bold text-ink tracking-tight mt-1">
                    {pack.title}
                  </h2>
                  <p className="text-xs text-ink/50 mt-1">{pack.subtitle}</p>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <button
                    onClick={() => openShareModal(pack.title, shareRefs)}
                    className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/75 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-all"
                  >
                    <Share2 size={12} />
                    Share
                  </button>

                  {allDone ? (
                    <div className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-success/15 border border-success/25 text-success text-xs font-semibold">
                      <Check size={12} strokeWidth={2.2} />
                      All Installed
                    </div>
                  ) : anyActive ? (
                    <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-overlay/[0.08] border border-overlay/[0.1] text-ink/70 text-xs font-semibold">
                      <div className="w-3 h-3 border-2 border-overlay/30 border-t-ink rounded-full animate-spin-cw" />
                      Installing…
                    </div>
                  ) : (
                    <button
                      onClick={() => enqueuePack(pack.appIds)}
                      className="
                        px-4 py-1.5 rounded-full text-xs font-semibold
                        bg-overlay/[0.08] text-ink border border-overlay/[0.12]
                        hover:bg-overlay/[0.14] hover:border-overlay/[0.2]
                        active:scale-95 transition-all duration-150
                      "
                    >
                      Install Pack
                    </button>
                  )}
                </div>
              </div>

              <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {packApps.map(app => {
                  const isInstalled = isAppInstalled(app.id, installedApps, phases);
                  return (
                    <div
                      key={app.id}
                      className="flex items-center gap-3.5 p-3.5 rounded-2xl bg-packRow border border-overlay/[0.06]"
                    >
                      <AppIcon
                        appId={app.id}
                        appName={app.name}
                        simpleIconSlug={app.simpleIconSlug}
                        accentColor={app.accentColor}
                        initial={app.iconInitial}
                        wingetId={app.wingetId}
                        launchExe={app.launchExe}
                        homepage={app.homepage}
                        size={40}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-ink truncate">
                            {app.name}
                          </span>
                          <span className="text-[11px] font-mono text-ink/35">
                            v{app.version}
                          </span>
                        </div>
                        <p className="text-xs text-ink/45 truncate mt-0.5">
                          {isInstalled ? 'Installed on this PC' : app.tagline}
                        </p>
                      </div>
                      <GetButton appId={app.id} size="sm" />
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* New Custom Pack Builder Modal */}
      <AnimatePresence>
        {builderOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setBuilderOpen(false)}
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-lg rounded-[22px] bg-surface border border-overlay/[0.1] shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
            >
              <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-overlay/[0.08]">
                <div>
                  <h2 className="text-base font-bold text-ink">New Custom Pack</h2>
                  <p className="text-xs text-muted">
                    Pick apps from the catalog or your installed PC apps
                  </p>
                </div>
                <button
                  onClick={() => setBuilderOpen(false)}
                  className="p-1.5 rounded-lg text-ink/40 hover:text-ink hover:bg-overlay/10"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="px-6 pt-4 pb-3 border-b border-overlay/[0.06] flex flex-col gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                    Pack Name
                  </label>
                  <input
                    type="text"
                    value={newPackName}
                    onChange={e => setNewPackName(e.target.value)}
                    placeholder="e.g. Fresh Dev Setup"
                    className="w-full h-9 px-3.5 rounded-xl bg-inset border border-overlay/[0.08] text-xs text-ink placeholder:text-ink/25 focus:outline-none focus:border-accent"
                  />
                </div>

                <div className="flex items-center gap-1.5">
                  {(
                    [
                      { id: 'curated', label: 'Curated' },
                      { id: 'installed', label: 'Installed' },
                      { id: 'winget', label: 'Search WinGet' },
                    ] as const
                  ).map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setPickerTab(t.id)}
                      className={`h-7 px-3 rounded-full text-xs font-medium transition-all ${
                        pickerTab === t.id
                          ? 'bg-ink text-canvas font-semibold'
                          : 'bg-overlay/[0.05] text-ink/55 hover:text-ink'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search
                    size={13}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/35 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={pickerQuery}
                    onChange={e => setPickerQuery(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && pickerTab === 'winget') {
                        triggerImmediateWingetSearch();
                      }
                    }}
                    placeholder={
                      pickerTab === 'winget'
                        ? 'Search any Windows app on WinGet (e.g. Notion, Discord, Python)...'
                        : 'Filter apps...'
                    }
                    className="w-full h-8 pl-8 pr-3 rounded-xl bg-inset border border-overlay/[0.08] text-xs text-ink placeholder:text-ink/30 focus:outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex-1 overflow-y-auto px-6 py-3 flex flex-col gap-1.5">
                {pickerTab === 'winget' ? (
                  searchingWinget ? (
                    <div className="py-10 flex flex-col items-center justify-center gap-2 text-xs text-ink/45">
                      <div className="w-5 h-5 border-2 border-overlay/15 border-t-accent rounded-full animate-spin-cw" />
                      Searching WinGet repository…
                    </div>
                  ) : wingetSearchError ? (
                    <div className="py-8 flex flex-col items-center justify-center gap-3 text-center px-6">
                      <p className="text-xs text-warning max-w-xs leading-relaxed">
                        Couldn&apos;t search the WinGet repository: {wingetSearchError}
                      </p>
                      <button
                        type="button"
                        onClick={() => setWingetRetryNonce(n => n + 1)}
                        className="h-7 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
                      >
                        Retry search
                      </button>
                    </div>
                  ) : pickerQuery.trim().length < 2 ? (
                    <p className="py-10 text-center text-xs text-ink/40">
                      Type at least 2 characters to search the full WinGet repository.
                    </p>
                  ) : wingetResults.length === 0 ? (
                    <p className="py-10 text-center text-xs text-ink/40">
                      No WinGet packages found for &ldquo;{pickerQuery.trim()}&rdquo;.
                    </p>
                  ) : (
                    wingetResults.map(pkg => {
                      const isPicked = Boolean(pickedApps[pkg.id]);
                      const ref: ShareAppRef = { id: pkg.id, name: pkg.name };
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => togglePicked(pkg.id, ref)}
                          className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                            isPicked
                              ? 'bg-inset border-accent/40'
                              : 'bg-transparent border-overlay/[0.05] hover:bg-overlay/[0.03]'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded-md flex items-center justify-center border flex-shrink-0 ${
                              isPicked ? 'bg-accent border-accent text-ink' : 'border-overlay/25'
                            }`}
                          >
                            {isPicked && <Check size={11} strokeWidth={2.5} />}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-ink truncate">
                              {pkg.name}
                            </div>
                            <div className="text-[11px] font-mono text-ink/40 truncate">
                              {pkg.id} · {pkg.version || 'Latest'}
                            </div>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold flex-shrink-0 ${
                              isPicked
                                ? 'bg-accent/20 text-accent'
                                : 'bg-overlay/[0.06] text-ink/60'
                            }`}
                          >
                            {isPicked ? 'Added' : '+ Add'}
                          </span>
                        </button>
                      );
                    })
                  )
                ) : (
                  (pickerTab === 'curated' ? curatedPool : installedPool)
                    .filter(({ ref }) => {
                      const q = pickerQuery.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        ref.name.toLowerCase().includes(q) ||
                        ref.id.toLowerCase().includes(q)
                      );
                    })
                    .map(({ key, ref }) => {
                      const isPicked = Boolean(pickedApps[key]) || Boolean(pickedApps[ref.id]);
                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => togglePicked(key, ref)}
                          className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                            isPicked
                              ? 'bg-inset border-accent/40'
                              : 'bg-transparent border-overlay/[0.05] hover:bg-overlay/[0.03]'
                          }`}
                        >
                          <span
                            className={`w-4 h-4 rounded-md flex items-center justify-center border flex-shrink-0 ${
                              isPicked ? 'bg-accent border-accent text-ink' : 'border-overlay/25'
                            }`}
                          >
                            {isPicked && <Check size={11} strokeWidth={2.5} />}
                          </span>
                          <div className="flex-1 min-w-0">
                            <div className="text-xs font-semibold text-ink truncate">
                              {ref.name}
                            </div>
                            <div className="text-[11px] font-mono text-ink/40 truncate">
                              {ref.id}
                            </div>
                          </div>
                        </button>
                      );
                    })
                )}
              </div>

              <div className="px-6 py-4 border-t border-overlay/[0.08] flex items-center justify-between">
                <span className="text-xs font-mono text-ink/50">
                  {Object.keys(pickedApps).length} selected
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBuilderOpen(false)}
                    className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={Object.keys(pickedApps).length === 0}
                    onClick={handleCreateCustomPack}
                    className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 disabled:opacity-40 transition-all"
                  >
                    Create Pack
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
