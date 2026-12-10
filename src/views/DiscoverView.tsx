import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'framer-motion';
import { BookmarkPlus, Package, Search, Sparkles } from 'lucide-react';
import { STARTER_PACKS } from '../data/packs';
import type {
  AiRecommendation,
  AiSearchResponse,
  AppCategory,
  WingetSearchResult,
} from '../types/catalog';
import type { CustomPack } from '../utils/shareCodec';
import SearchBar from '../components/SearchBar';
import CategoryPills from '../components/CategoryPills';
import StarterPackCard from '../components/StarterPackCard';
import AppCard from '../components/AppCard';
import AppDetailView from '../components/AppDetailView';
import AppIcon from '../components/AppIcon';
import GetButton from '../components/GetButton';
import { useInstallStore } from '../store/installStore';

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="text-xl font-bold text-ink mb-4 tracking-tight">
      {children}
    </h2>
  );
}

export default function DiscoverView() {
  const search = useInstallStore(s => s.searchQuery);
  const setSearch = useInstallStore(s => s.setSearchQuery);
  const category = useInstallStore(s => s.selectedCategory);
  const setCategory = useInstallStore(s => s.setSelectedCategory);
  const selectedApp = useInstallStore(s => s.selectedApp);
  const setSelectedApp = useInstallStore(s => s.setSelectedApp);
  const openWingetResultDetail = useInstallStore(s => s.openWingetResultDetail);
  const aiConfig = useInstallStore(s => s.aiConfig);
  const aiConfigError = useInstallStore(s => s.aiConfigError);
  const setAiSettingsOpen = useInstallStore(s => s.setAiSettingsOpen);
  const pushToast = useInstallStore(s => s.pushToast);
  // Stage 3a: curated + generated apps merged (curated wins on conflicts).
  const catalog = useInstallStore(s => s.mergedCatalog);

  const [wingetResults, setWingetResults] = useState<WingetSearchResult[]>([]);
  const [searchingWinget, setSearchingWinget] = useState(false);
  const [wingetSearchError, setWingetSearchError] = useState<string | null>(null);
  const [wingetRetryNonce, setWingetRetryNonce] = useState(0);
  const [aiPicks, setAiPicks] = useState<AiRecommendation[]>([]);
  const [aiFinding, setAiFinding] = useState(false);
  const [highlightResults, setHighlightResults] = useState(false);
  const resultsSectionRef = useRef<HTMLDivElement | null>(null);

  function handleFindAndInstall(appName: string) {
    setSearch(appName);
    setHighlightResults(true);
    setTimeout(() => {
      resultsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    setTimeout(() => {
      setHighlightResults(false);
    }, 1200);
  }

  const isAiConfigured = Boolean(
    aiConfig && (aiConfig.provider === 'ollama' || aiConfig.apiKey.trim())
  );

  async function handleAiFind() {
    const trimmed = search.trim();
    if (!trimmed) return;
    if (!isAiConfigured || aiConfigError) {
      if (aiConfigError) {
        pushToast({ message: aiConfigError, type: 'error' });
      }
      setAiSettingsOpen(true);
      return;
    }
    setAiFinding(true);
    try {
      const resp = await invoke<AiSearchResponse>('ai_search_apps', {
        userIntent: trimmed,
      });
      setAiPicks(resp.recommendations ?? []);
      if (!resp.recommendations || resp.recommendations.length === 0) {
        pushToast({ message: 'AI returned no matching Windows recommendations.', type: 'info' });
      }
    } catch (err) {
      pushToast({
        message: `AI Find failed: ${typeof err === 'string' ? err : String(err)}`,
        type: 'error',
      });
    } finally {
      setAiFinding(false);
    }
  }

  function handleSaveAiPicksAsPack() {
    if (aiPicks.length === 0) return;
    try {
      const raw = localStorage.getItem('getx_custom_packs');
      const existing: CustomPack[] = raw ? JSON.parse(raw) : [];
      const newPack: CustomPack = {
        id: `custom-${Date.now()}`,
        name: `AI: ${search.trim().slice(0, 32) || 'Recommended Apps'}`,
        createdAt: new Date().toISOString(),
        apps: aiPicks.map(p => ({ id: p.wingetId, name: p.name })),
      };
      localStorage.setItem('getx_custom_packs', JSON.stringify([newPack, ...existing]));
      pushToast({ message: `Saved "${newPack.name}" to My Custom Packs`, type: 'info' });
    } catch {
      pushToast({ message: 'Failed to save custom pack', type: 'error' });
    }
  }

  const catalogWingetIds = useMemo(
    () =>
      new Set(
        catalog
          .map(a => a.wingetId?.toLowerCase())
          .filter((id): id is string => Boolean(id))
      ),
    [catalog]
  );

  useEffect(() => {
    const trimmed = search.trim();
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
          if (!cancelled) {
            setWingetResults(
              results.filter(r => !catalogWingetIds.has(r.id.toLowerCase()))
            );
          }
        })
        .catch(err => {
          // Distinguish "no results" from "the repository search failed" so a
          // winget outage never reads as "this app doesn't exist".
          if (!cancelled) {
            setWingetSearchError(typeof err === 'string' ? err : String(err));
          }
        })
        .finally(() => {
          if (!cancelled) setSearchingWinget(false);
        });
    }, 400);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [search, catalogWingetIds, wingetRetryNonce]);

  const filtered = useMemo(() => {
    const matches = catalog.filter(app => {
      const matchesSearch =
        !search ||
        app.name.toLowerCase().includes(search.toLowerCase()) ||
        (app.publisher ?? '').toLowerCase().includes(search.toLowerCase()) ||
        app.tagline.toLowerCase().includes(search.toLowerCase());
      const matchesCat = category === 'All' || app.category === category;
      return matchesSearch && matchesCat;
    });
    return matches;
  }, [catalog, search, category]);

  // Hero rows stay curated-only: generated apps appear in search and
  // category filtering, never in "Better Than the Store" or "Most Downloaded".
  const mostDownloaded = useMemo(
    () =>
      filtered
        .filter(app => !app.source || app.source === 'curated')
        .sort((a, b) => (b.downloadCount ?? 0) - (a.downloadCount ?? 0)),
    [filtered]
  );

  const betterThanStore = useMemo(
    () =>
      catalog.filter(
        a => (!a.source || a.source === 'curated') && a.storeVersionsBehind > 0
      ),
    [catalog]
  );

  const isSearching = search !== '' || category !== 'All';

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <AnimatePresence mode="wait">
        {selectedApp ? (
          <AppDetailView
            key={selectedApp.id}
            app={selectedApp}
            onBack={() => setSelectedApp(null)}
          />
        ) : (
          <motion.div
            key="discover"
            initial={{ opacity: 0, x: -24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.25, ease: [0.25, 0.46, 0.45, 0.94] }}
            className="scroll-container flex flex-col h-full overflow-y-auto"
            style={{
              scrollbarWidth: 'thin',
              scrollbarColor: 'var(--scrollbar-color) transparent',
            }}
          >
            {/* Page header */}
            <div className="px-8 pt-7 pb-0">
              <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
                Discover
              </h1>
              <p className="text-muted text-sm mb-5">
                Better than the Store. Direct, fresh, verified.
              </p>

              <SearchBar
                value={search}
                onChange={v => {
                  setSearch(v);
                  if (!v.trim()) setAiPicks([]);
                }}
                onAiFind={() => void handleAiFind()}
                aiLoading={aiFinding}
              />
              <div className="mt-3">
                <CategoryPills active={category} onChange={setCategory} />
              </div>
            </div>

            {/* If searching: show AI Picks (when triggered) + filtered catalog grid + WinGet Repository Results */}
            {isSearching ? (
              <div className="px-8 pt-6 pb-10">
                {aiPicks.length > 0 && (
                  <div className="mb-7">
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <div className="flex items-center gap-2">
                        <Sparkles size={16} className="text-accent" />
                        <h2 className="text-lg font-bold text-ink tracking-tight">
                          AI Picks for Your Request
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={handleSaveAiPicksAsPack}
                        className="inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
                      >
                        <BookmarkPlus size={12} />
                        Save All as Custom Pack
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
                      {aiPicks.map(pick => (
                        <div
                          key={pick.wingetId}
                          className="flex flex-col justify-between gap-3 p-4 rounded-2xl bg-surface border border-accent/25"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <span className="text-sm font-semibold text-ink truncate">
                                {pick.name}
                              </span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-overlay/[0.06] text-ink/70 border border-overlay/[0.08] flex-shrink-0">
                                {pick.licenseType}
                              </span>
                            </div>
                            <p className="text-xs text-ink/60 leading-relaxed">
                              {pick.tagline}
                            </p>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-overlay/[0.06]">
                            <code className="text-[11px] font-mono text-ink/40 truncate">
                              {pick.wingetId}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleFindAndInstall(pick.name)}
                              className="h-7 px-3 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition flex-shrink-0"
                            >
                              Find &amp; Install
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div
                  ref={resultsSectionRef}
                  className={`scroll-mt-4 rounded-2xl transition-colors duration-500 ${
                    highlightResults ? 'ring-1 ring-accent/50 bg-accent/[0.04] p-3 -m-3' : ''
                  }`}
                >
                <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
                  <SectionTitle>
                    {filtered.length} result{filtered.length !== 1 ? 's' : ''}
                    {category !== 'All' ? ` in ${category}` : ''}
                  </SectionTitle>
                </div>
                {filtered.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-overlay/[0.04] border border-overlay/[0.08] flex items-center justify-center mb-4">
                      <Search size={22} className="text-ink/30" />
                    </div>
                    <p className="text-ink/40 text-sm">
                      No apps found for &ldquo;{search}&rdquo;
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 xl:grid-cols-3 gap-2.5">
                    {filtered.map(app => (
                      <AppCard
                        key={app.id}
                        app={app}
                        variant="grid"
                        onSelect={setSelectedApp}
                      />
                    ))}
                  </div>
                )}

                {search.trim().length >= 2 && (
                  <div className="mt-8">
                    <div className="flex items-center gap-2.5 mb-4">
                      <h2 className="text-xl font-bold text-ink tracking-tight">
                        WinGet Repository Results
                      </h2>
                      {searchingWinget && (
                        <div className="w-3.5 h-3.5 border-2 border-overlay/20 border-t-accent rounded-full animate-spin-cw" />
                      )}
                    </div>

                    {wingetSearchError ? (
                      <div className="flex flex-col items-start gap-3 px-4 py-4 rounded-2xl bg-warning/10 border border-warning/25">
                        <p className="text-xs text-ink/75 leading-relaxed">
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
                    ) : !searchingWinget && wingetResults.length === 0 ? (
                      <div className="flex items-center gap-3 px-4 py-4 rounded-2xl bg-overlay/[0.03] border border-overlay/[0.06] text-xs text-ink/45">
                        <Package size={15} className="text-ink/30 flex-shrink-0" />
                        No additional WinGet packages matched &ldquo;{search.trim()}&rdquo;.
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 xl:grid-cols-3 gap-2.5">
                        {wingetResults.map(pkg => {
                          const initial = pkg.name
                            .split(/\s+/)
                            .slice(0, 2)
                            .map(w => w[0]?.toUpperCase() ?? '')
                            .join('') || 'WG';
                          return (
                            <div
                              key={pkg.id}
                              onClick={() => openWingetResultDetail(pkg)}
                              className="flex items-center gap-3.5 px-4 py-3.5 rounded-[20px] cursor-pointer transition duration-200 hover:bg-overlay/[0.06] active:scale-[0.99]"
                              style={{ background: 'var(--card-ghost)' }}
                            >
                              <AppIcon
                                appId={pkg.id}
                                appName={pkg.name}
                                simpleIconSlug={null}
                                accentColor='rgb(var(--icon-fallback))'
                                initial={initial}
                                wingetId={pkg.id}
                                size={44}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-semibold text-ink truncate">
                                  {pkg.name}
                                </div>
                                <div className="text-xs text-muted mt-0.5 truncate font-mono">
                                  {pkg.id}
                                </div>
                                <div className="text-[11px] text-ink/35 mt-1 font-mono">
                                  {pkg.version || 'Latest'} ·{' '}
                                  {pkg.source?.toLowerCase() === 'msstore'
                                    ? 'Microsoft Store'
                                    : 'WinGet Repository'}
                                </div>
                              </div>
                              <div onClick={e => e.stopPropagation()} className="flex-shrink-0">
                                <GetButton appId={pkg.id} wingetName={pkg.name} wingetSource={pkg.source} size="sm" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                </div>
              </div>
            ) : (
              <>
                {/* Section 1: Starter Packs */}
                <div className="px-8 pt-7">
                  <SectionTitle>1-Click Starter Packs</SectionTitle>
                  <div className="flex gap-3">
                    {STARTER_PACKS.map(pack => (
                      <StarterPackCard
                        key={pack.id}
                        pack={pack}
                        apps={catalog}
                      />
                    ))}
                  </div>
                </div>

                {/* Section 2: Better Than the Store */}
                <div className="px-8 pt-7">
                  <SectionTitle>Better Than the Store</SectionTitle>
                  <div
                    className="flex gap-3 overflow-x-auto pb-2 no-scrollbar"
                  >
                    {betterThanStore.map(app => (
                      <AppCard
                        key={app.id}
                        app={app}
                        variant="row"
                        showStorePill
                        onSelect={setSelectedApp}
                      />
                    ))}
                  </div>
                </div>

                {/* Section 3: Most Downloaded */}
                <div className="px-8 pt-7 pb-8">
                  <SectionTitle>Most Downloaded</SectionTitle>
                  <div className="grid grid-cols-2 xl:grid-cols-3 gap-2.5">
                    {mostDownloaded.map((app, i) => (
                      <AppCard
                        key={app.id}
                        app={app}
                        variant="grid"
                        rank={i + 1}
                        onSelect={setSelectedApp}
                      />
                    ))}
                  </div>
                </div>
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
