import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  Copy,
  ExternalLink,
  FileText,
  Info,
  Layers,
  Minus,
  Package,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Store,
  X,
  Zap,
} from 'lucide-react';
import { useInstallStore, UPDATE_MODE_LABELS, resolveUpdateMode } from '../store/installStore';
import type { AiAppAnalysis, CatalogApp, UpdateMode, WingetPackageDetails } from '../types/catalog';
import AppIcon from './AppIcon';
import GetButton from './GetButton';

interface AppDetailViewProps {
  app: CatalogApp;
  onBack: () => void;
}

/** True only for a real 64-hex-character SHA-256 digest; placeholders in the
 *  bundled catalog must never be presented as verification. */
function isValidSha256Hex(hash: string | undefined): boolean {
  return typeof hash === 'string' && /^[0-9a-fA-F]{64}$/.test(hash.trim());
}

/** "1.8M downloads" line for the detail view header. Only rendered when a
 *  count exists — apps without one (generated, live WinGet results) show
 *  nothing, never a 0. */
function downloadCountDisplay(app: CatalogApp): string | null {
  const count = app.downloadCount ?? 0;
  if (!count) return null;
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M downloads`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(0)}K downloads`;
  return `${count} downloads`;
}

function MetaItem({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="flex flex-col items-center justify-center text-center px-3">
      <span className="text-xs text-muted mb-1">{label}</span>
      <span className={`text-sm font-semibold truncate max-w-full ${accent ? 'text-success' : 'text-ink'}`}>
        {value}
      </span>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className="ml-2 text-ink/30 hover:text-ink/70 transition-colors"
      title="Copy SHA256"
    >
      {copied ? (
        <Check size={13} className="text-success" strokeWidth={2} />
      ) : (
        <Copy size={13} strokeWidth={1.75} />
      )}
    </button>
  );
}

export default function AppDetailView({ app, onBack }: AppDetailViewProps) {
  const openShareModal = useInstallStore(s => s.openShareModal);
  const aiConfig = useInstallStore(s => s.aiConfig);
  const aiConfigError = useInstallStore(s => s.aiConfigError);
  const setAiSettingsOpen = useInstallStore(s => s.setAiSettingsOpen);
  const aiAnalysisCache = useInstallStore(s => s.aiAnalysisCache);
  const setAiAnalysisCache = useInstallStore(s => s.setAiAnalysisCache);
  const setSearchQuery = useInstallStore(s => s.setSearchQuery);
  const setSelectedApp = useInstallStore(s => s.setSelectedApp);
  const setActiveNav = useInstallStore(s => s.setActiveNav);
  const pushToast = useInstallStore(s => s.pushToast);
  const updatePrefs = useInstallStore(s => s.updatePrefs);
  const setAppUpdateMode = useInstallStore(s => s.setAppUpdateMode);
  const isInstalled = useInstallStore(s => Boolean(s.installedApps[app.id]));
  // The local safety audit's real file-level signature check for this app,
  // when one exists. Catalog metadata below must never be presented as this.
  const auditEntry = useInstallStore(s => {
    const audit = s.safetyAudit;
    if (!audit) return null;
    return (
      audit.apps.find(a => a.appId === app.id) ??
      audit.apps.find(
        a => app.wingetId && a.wingetId && a.wingetId.toLowerCase() === app.wingetId.toLowerCase()
      ) ??
      null
    );
  });

  const [wingetDetails, setWingetDetails] = useState<WingetPackageDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const cacheKey = app.wingetId ?? app.id;
  const aiAnalysis: AiAppAnalysis | null = aiAnalysisCache[cacheKey] ?? null;
  const isAiConfigured = Boolean(
    aiConfig && (aiConfig.provider === 'ollama' || aiConfig.apiKey.trim())
  );

  useEffect(() => {
    setWingetDetails(null);
    setFailedImages({});
    setLightboxUrl(null);
    if (!app.wingetId) return;

    let cancelled = false;
    setLoadingDetails(true);
    invoke<WingetPackageDetails>('get_winget_details', { wingetId: app.wingetId })
      .then(details => {
        if (!cancelled) setWingetDetails(details);
      })
      .catch(() => {
        // Fallback to catalog metadata when offline or winget unavailable
      })
      .finally(() => {
        if (!cancelled) setLoadingDetails(false);
      });

    return () => {
      cancelled = true;
    };
  }, [app.id, app.wingetId]);

  const publisherDisplay = wingetDetails?.publisher ?? app.publisher;
  const homepageDisplay = wingetDetails?.homepage ?? app.homepage;
  const aboutText = wingetDetails?.description ?? app.description ?? app.tagline;

  const visiblePreviews = useMemo(() => {
    const urls = [
      ...(app.screenshots ?? []),
      ...(wingetDetails?.screenshots ?? []),
    ];
    if (wingetDetails?.previewImage && !urls.includes(wingetDetails.previewImage)) {
      urls.push(wingetDetails.previewImage);
    }
    return urls.filter(src => !failedImages[src]);
  }, [app.screenshots, wingetDetails?.screenshots, wingetDetails?.previewImage, failedImages]);

  const isMsStoreSource = app.downloadLabel.toLowerCase() === 'msstore';
  const isGeneratedOrWinget =
    Boolean(app.isWingetResult) || (Boolean(app.source) && app.source !== 'curated');
  const sourceLabel = app.isWingetResult
    ? isMsStoreSource
      ? 'MS Store'
      : 'WinGet'
    : app.source === 'custom'
      ? 'Custom Catalog'
      : 'WinGet';

  async function handleRunAiAnalysis() {
    if (!isAiConfigured || aiConfigError) {
      if (aiConfigError) {
        pushToast({ message: aiConfigError, type: 'error' });
      }
      setAiSettingsOpen(true);
      return;
    }
    setAiLoading(true);
    try {
      const result = await invoke<AiAppAnalysis>('ai_analyze_app', {
        appName: app.name,
        wingetId: app.wingetId ?? null,
        publisher: publisherDisplay,
        homepage: homepageDisplay ?? null,
        description: aboutText,
      });
      setAiAnalysisCache(cacheKey, result);
    } catch (err) {
      pushToast({
        message: `AI analysis failed: ${typeof err === 'string' ? err : String(err)}`,
        type: 'error',
      });
    } finally {
      setAiLoading(false);
    }
  }

  return (
    <motion.div
      key={app.id}
      initial={{ opacity: 0, x: 48 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 48 }}
      transition={{ duration: 0.28, ease: [0.25, 0.46, 0.45, 0.94] }}
      className="flex flex-col h-full overflow-y-auto"
      style={{ scrollbarWidth: 'none' }}
    >
      {/* Back button */}
      <div className="px-8 pt-6 pb-0">
        <button
          onClick={onBack}
          className="flex items-center gap-1.5 text-ink/40 hover:text-ink/80 text-sm transition-colors"
        >
          <ChevronLeft size={16} strokeWidth={1.75} />
          Back
        </button>
      </div>

      {/* Header */}
      <div className="flex items-start gap-5 px-8 pt-6 pb-6">
        <AppIcon
          appId={app.id}
          appName={app.name}
          simpleIconSlug={app.simpleIconSlug}
          accentColor={app.accentColor}
          initial={app.iconInitial}
          wingetId={app.wingetId}
          launchExe={app.launchExe}
          homepage={homepageDisplay}
          size={80}
        />
        <div className="flex-1 min-w-0">
          <h1 className="text-3xl font-bold text-ink leading-tight">{app.name}</h1>
          <p className="text-muted text-sm mt-1">{publisherDisplay}</p>
          {downloadCountDisplay(app) && (
            <p className="text-ink/40 text-xs mt-1">{downloadCountDisplay(app)}</p>
          )}
          <p className="text-ink/50 text-sm mt-2 leading-relaxed">{app.tagline}</p>
          {app.source === 'custom' && (
            <span
              className="inline-flex items-center mt-2 px-2 py-0.5 rounded-full text-[10px] font-medium bg-overlay/[0.06] text-ink/50 border border-overlay/[0.08]"
              title="This app comes from the custom catalog URL set in Settings"
            >
              From your custom catalog
            </span>
          )}
        </div>
        <div className="flex-shrink-0 mt-1 flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              openShareModal(
                app.name,
                [
                  {
                    id: app.wingetId ?? app.id,
                    name: app.name,
                    ...(!app.isWingetResult ? { catalogId: app.id } : {}),
                  },
                ],
                true
              )
            }
            className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-all"
          >
            <Share2 size={13} />
            Share
          </button>
          <GetButton
            appId={app.id}
            wingetName={app.isWingetResult ? app.name : undefined}
            size="md"
          />
        </div>
      </div>

      {/* Metadata strip */}
      <div
        className="mx-8 grid grid-cols-5 divide-x divide-overlay/[0.08] px-4 py-4 rounded-2xl border border-overlay/[0.08]"
        style={{ background: 'var(--card-raised)' }}
      >
        <MetaItem
          label={isGeneratedOrWinget ? 'Source' : 'Total Installs'}
          value={isGeneratedOrWinget ? sourceLabel : app.downloadLabel || '—'}
        />
        <MetaItem
          label={isInstalled ? 'Signature (local scan)' : 'Safety Status'}
          value={
            isInstalled
              ? auditEntry?.signatureStatus ?? 'Unknown'
              : `${app.safetyStatus} (catalog)`
          }
          accent
        />
        <MetaItem label="Version" value={app.version || 'Latest'} />
        <MetaItem label="Architecture" value={app.arch || '—'} />
        <MetaItem label="Package Size" value={app.size || '—'} />
      </div>

      {/* Update mode override (only meaningful for installed apps) */}
      {isInstalled && (
        <div className="mx-8 mt-3 flex items-center gap-3 px-4 py-2.5 rounded-2xl border border-overlay/[0.08]" style={{ background: 'var(--card-raised)' }}>
          <Zap size={13} className="text-ink/40 flex-shrink-0" strokeWidth={1.75} />
          <span className="text-xs text-muted flex-1">
            Update mode{' '}
            <span className="text-ink/60">
              (currently {UPDATE_MODE_LABELS[resolveUpdateMode(updatePrefs, app.id)]})
            </span>
          </span>
          <select
            value={updatePrefs.perApp[app.id] ?? 'global'}
            onChange={e => {
              const v = e.target.value;
              void setAppUpdateMode(app.id, v === 'global' ? null : (v as UpdateMode));
            }}
            aria-label={`Update mode for ${app.name}`}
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
        </div>
      )}

      {/* About & Metadata */}
      <div
        className="mx-8 mt-4 rounded-[20px] p-5"
        style={{ background: 'var(--card-raised)' }}
      >
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-ink flex items-center gap-2">
            <FileText size={16} className="text-ink/60" strokeWidth={1.75} />
            About
          </h2>
          {loadingDetails && (
            <span className="text-[11px] text-ink/35">Fetching WinGet metadata…</span>
          )}
        </div>
        <p className="text-sm text-ink/75 leading-relaxed whitespace-pre-line">
          {aboutText}
        </p>

        {(wingetDetails?.license || homepageDisplay || app.wingetId) && (
          <div className="mt-4 pt-3.5 border-t border-overlay/[0.06] flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink/50">
            {wingetDetails?.license && (
              <span>
                License: <span className="text-ink/80 font-medium">{wingetDetails.license}</span>
              </span>
            )}
            {app.wingetId && (
              <span>
                Package ID: <code className="font-mono text-ink/75">{app.wingetId}</code>
              </span>
            )}
            {homepageDisplay && (
              <a
                href={homepageDisplay}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline"
              >
                Official Website
                <ExternalLink size={11} strokeWidth={2} />
              </a>
            )}
          </div>
        )}
      </div>

      {/* On-Demand AI Pros, Cons & Comparison */}
      <div
        className="mx-8 mt-4 rounded-[20px] p-5"
        style={{ background: 'var(--card-raised)' }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-accent" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">AI Pros, Cons &amp; Comparison</h2>
          </div>

          {aiAnalysis && (
            <button
              type="button"
              onClick={() => void handleRunAiAnalysis()}
              disabled={aiLoading}
              title="Refresh AI analysis"
              className="inline-flex items-center gap-1.5 h-7 px-3 rounded-full text-xs font-medium bg-overlay/[0.06] text-ink/75 hover:text-ink hover:bg-overlay/[0.12] disabled:opacity-50 transition-all"
            >
              <RefreshCw size={11} className={aiLoading ? 'animate-spin-cw' : ''} />
              {aiLoading ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
        </div>

        {!aiAnalysis && (
          <button
            type="button"
            onClick={() => void handleRunAiAnalysis()}
            disabled={aiLoading}
            className="mt-3 w-full bg-ai/15 hover:bg-ai/25 border border-ai-line/40 hover:border-ai-line rounded-xl px-4 py-3 cursor-pointer active:scale-[0.99] transition-all flex items-center justify-between gap-3 disabled:opacity-50"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles size={15} className="text-ai-ink flex-shrink-0" />
              <span className="text-xs font-semibold text-ink truncate">
                {aiLoading
                  ? `Analyzing ${app.name}…`
                  : 'Analyze Pros, Cons & Alternatives with AI'}
              </span>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-ai/25 text-ai-ink-strong flex-shrink-0">
              {aiLoading ? 'Running…' : 'Run AI →'}
            </span>
          </button>
        )}

        {aiAnalysis && (
          <div className="mt-4 flex flex-col gap-4">
            <div className="p-3.5 rounded-xl bg-inset border border-overlay/[0.06]">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-ink/40 mb-1">
                Verdict
              </div>
              <p className="text-xs text-ink/85 leading-relaxed">{aiAnalysis.verdict}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-inset border border-success/20">
                <div className="text-[11px] font-semibold text-success mb-2">Pros</div>
                <ul className="flex flex-col gap-1.5">
                  {aiAnalysis.pros.map((pro, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-ink/80">
                      <Check size={12} className="text-success mt-0.5 flex-shrink-0" />
                      <span>{pro}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="p-3.5 rounded-xl bg-inset border border-warning/20">
                <div className="text-[11px] font-semibold text-warning mb-2">Cons</div>
                <ul className="flex flex-col gap-1.5">
                  {aiAnalysis.cons.map((con, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-ink/80">
                      <Minus size={12} className="text-warning mt-0.5 flex-shrink-0" />
                      <span>{con}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {aiAnalysis.comparison.length > 0 && (
              <div className="rounded-xl overflow-hidden border border-overlay/[0.08] bg-inset">
                <div className="grid grid-cols-3 px-3.5 py-2.5 bg-overlay/[0.03] border-b border-overlay/[0.06] text-[11px] font-semibold text-ink/60">
                  <span>Criterion</span>
                  <span className="text-ink">{app.name}</span>
                  <span className="text-accent">{aiAnalysis.alternative.name}</span>
                </div>
                {aiAnalysis.comparison.map((row, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-3 gap-2 px-3.5 py-2.5 text-xs border-b last:border-b-0 border-overlay/[0.05]"
                  >
                    <span className="text-ink/50 font-medium">{row.criterion}</span>
                    <span className="text-ink/85">{row.currentApp}</span>
                    <span className="text-ink/75">{row.alternativeApp}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-ink/50">
                Alternative: <span className="text-ink/80 font-medium">{aiAnalysis.alternative.name}</span> — {aiAnalysis.alternative.summary}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery(aiAnalysis.alternative.name);
                  setSelectedApp(null);
                  setActiveNav('discover');
                }}
                className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.08] text-ink hover:bg-overlay/[0.14] transition-all flex-shrink-0"
              >
                Search / View {aiAnalysis.alternative.name} in GetX
                <ArrowRight size={12} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Preview Gallery (hidden completely if no valid image URLs exist) */}
      {visiblePreviews.length > 0 && (
        <div
          className="mx-8 mt-4 rounded-[20px] p-5 border border-overlay/[0.08]"
          style={{ background: 'var(--card-raised)' }}
        >
          <h2 className="text-sm font-semibold text-ink mb-4 flex items-center gap-2">
            <Layers size={16} className="text-ink/60" strokeWidth={1.75} />
            Preview
          </h2>

          <div className={`grid gap-3 ${visiblePreviews.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {visiblePreviews.map((src, idx) => (
              <button
                key={src}
                type="button"
                onClick={() => setLightboxUrl(src)}
                className="rounded-xl overflow-hidden border border-overlay/[0.08] bg-black/40 aspect-video max-h-64 w-full hover:border-overlay/[0.2] transition-colors cursor-zoom-in"
              >
                <img
                  src={src}
                  alt={`${app.name} preview ${idx + 1}`}
                  onError={() => setFailedImages(prev => ({ ...prev, [src]: true }))}
                  className="w-full h-full object-cover"
                />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Security information card — curated data only. Generated and
          custom-catalog apps have no signature/scan data, so the unverified
          claims below must not be shown for them. Catalog metadata is clearly
          labeled as such; only the local safety audit verifies files on disk. */}
      {(!app.source || app.source === 'curated') && (
      <div
        className="mx-8 mt-4 rounded-[20px] p-5"
        style={{ background: 'var(--card-raised)' }}
      >
        <h2 className="text-sm font-semibold text-ink mb-4 flex items-center gap-2">
          <ShieldCheck size={16} className="text-ink/60" strokeWidth={2} />
          Security information
        </h2>
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <Info size={15} className="text-ink/40 mt-0.5 flex-shrink-0" strokeWidth={2} />
            <div>
              <span className="text-sm text-ink/80 font-medium">Publisher (catalog metadata)</span>
              <p className="text-xs text-muted mt-0.5">
                Listed publisher: {publisherDisplay}. Catalog/publisher information — not a check
                of any file on this PC.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Info size={15} className="text-ink/40 mt-0.5 flex-shrink-0" strokeWidth={2} />
            <div>
              <span className="text-sm text-ink/80 font-medium">Catalog scan note</span>
              <p className="text-xs text-muted mt-0.5">
                {app.safetySummary} — catalog/publisher metadata, not a malware scan of your
                installed copy.
              </p>
            </div>
          </div>
          {isInstalled && (
            <div className="flex items-start gap-3">
              {auditEntry?.signatureStatus === 'Valid' ? (
                <Check size={15} className="text-success mt-0.5 flex-shrink-0" strokeWidth={2.2} />
              ) : (
                <Info size={15} className="text-ink/40 mt-0.5 flex-shrink-0" strokeWidth={2} />
              )}
              <div>
                <span className="text-sm text-ink/80 font-medium">
                  Installed file signature (local scan)
                </span>
                <p className="text-xs text-muted mt-0.5">
                  {auditEntry?.signatureStatus === 'Valid'
                    ? `Signed — verified on this PC by the local safety scan${auditEntry.signer ? ` (${auditEntry.signer})` : ''}.`
                    : auditEntry?.signatureStatus === 'NotSigned'
                      ? 'Not signed — found by the local safety scan on this PC.'
                      : 'Unknown — no file-level signature check is available for this app.'}
                </p>
              </div>
            </div>
          )}
          {isValidSha256Hex(app.sha256) && (
            <div className="flex items-start gap-3">
              <Info size={15} className="text-ink/40 mt-0.5 flex-shrink-0" strokeWidth={2} />
              <div>
                <span className="text-sm text-ink/80 font-medium">Published SHA-256 (catalog)</span>
                <div className="flex items-center gap-1 mt-0.5">
                  <code className="text-[11px] text-muted font-mono">
                    {app.sha256.slice(0, 24)}…
                  </code>
                  <CopyButton text={app.sha256} />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      )}

      {/* Source and verification (Stage 3b) — restrained, factual trust
          info for every app. Semantic tokens only, no emojis. */}
      <div className="mx-8 mt-4 rounded-[20px] p-5 bg-surface border border-overlay/[0.08]">
        <h2 className="text-sm font-semibold text-ink mb-3 flex items-center gap-2">
          <ShieldCheck size={16} className="text-ink/60" strokeWidth={1.75} />
          Source and verification
        </h2>
        <div className="flex flex-col gap-2 text-xs text-muted leading-relaxed">
          {app.source === 'custom' && (
            <p className="text-warning font-medium">
              From a custom catalog you added. Not reviewed by GetX.
            </p>
          )}
          {app.wingetId && (
            <p>
              Installer is checked against the hash in its WinGet manifest
              before it runs.
            </p>
          )}
          {app.installMethod === 'portable_zip' && (
            <p>
              {isValidSha256Hex(app.sha256)
                ? 'Download is verified against a SHA-256 checksum before it runs.'
                : 'Hash not available for this download.'}
            </p>
          )}
          {isValidSha256Hex(app.sha256) && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-ink/50">SHA-256:</span>
              <code className="text-[11px] font-mono text-ink/70 break-all">
                {app.sha256}
              </code>
              <CopyButton text={app.sha256} />
            </div>
          )}
          <p className="text-ink/45">
            These are catalog/publisher details about the package — not a
            verification of any file installed on this PC. Installed apps are
            file-checked by GetX's local safety scan instead.
          </p>
        </div>
      </div>

      {/* Store Version Diff Banner (curated catalog apps only) OR Source Info (WinGet / generated / custom) */}
      {isGeneratedOrWinget ? (
        <div
          className="mx-8 mt-4 mb-8 rounded-[20px] p-5 border border-overlay/[0.08]"
          style={{ background: 'var(--card-raised)' }}
        >
          <h2 className="text-sm font-semibold text-ink mb-3 flex items-center gap-2">
            <Package size={16} className="text-ink/60" strokeWidth={1.75} />
            Package Source
          </h2>
          <div className="flex items-center gap-2.5">
            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-accent/15 text-accent border border-accent/25">
              {app.isWingetResult
                ? isMsStoreSource
                  ? 'Microsoft Store'
                  : 'WinGet Repository'
                : app.source === 'custom'
                  ? 'Custom Catalog'
                  : 'WinGet Repository'}
            </span>
            <span className="text-xs text-ink/50">
              Installed directly via Windows Package Manager ({app.wingetId ?? app.id})
            </span>
          </div>
        </div>
      ) : (
        <div
          className={`mx-8 mt-4 mb-8 rounded-[20px] p-5 ${app.storeVersion
            ? 'bg-accent/[0.08] border border-accent/20'
            : 'bg-warning/[0.08] border border-warning/20'}`}
        >
          <h2 className="text-sm font-semibold text-ink mb-4 flex items-center gap-2">
            <Store size={16} className="text-ink/60" strokeWidth={1.75} />
            vs. Microsoft Store
          </h2>

          {app.storeVersion ? (
            <div className="flex items-center gap-6">
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted uppercase tracking-wider">Direct Download</span>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-bold text-ink">v{app.version}</span>
                  <span className="px-2 py-0.5 rounded-full bg-success/15 text-success text-[10px] font-bold">
                    LATEST
                  </span>
                </div>
              </div>
              <div className="text-muted text-xl">vs</div>
              <div className="flex flex-col gap-1">
                <span className="text-[11px] text-muted uppercase tracking-wider">Microsoft Store</span>
                <div className="flex items-center gap-2">
                  <span className="text-lg font-bold text-ink/50">v{app.storeVersion}</span>
                  <span className="px-2 py-0.5 rounded-full bg-warning/15 text-warning text-[10px] font-bold whitespace-nowrap">
                    {app.storeVersionsBehind}v BEHIND
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-warning/80">Not available on Microsoft Store — direct download only.</p>
          )}

          {app.storeNote && (
            <p className="text-xs text-muted mt-3 leading-relaxed border-t border-overlay/5 pt-3">
              {app.storeNote}
            </p>
          )}
        </div>
      )}

      {/* Full-size preview modal */}
      <AnimatePresence>
        {lightboxUrl && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setLightboxUrl(null)}
            className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-8"
          >
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="Close preview"
              className="absolute top-6 right-6 p-2 rounded-full bg-overlay/10 text-ink/80 hover:bg-overlay/20 hover:text-ink transition-colors"
            >
              <X size={18} />
            </button>
            <img
              src={lightboxUrl}
              alt={`${app.name} full preview`}
              onClick={e => e.stopPropagation()}
              className="max-w-full max-h-full rounded-2xl border border-overlay/15 shadow-2xl object-contain"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
