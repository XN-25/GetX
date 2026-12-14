import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';
import { applyTheme } from '../hooks/useTheme';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import catalogData from '../data/catalog.json';
import generatedBundledData from '../data/catalog.generated.json';
import type {
  AiAppAnalysis,
  AiConfig,
  AppCategory,
  AppUpdateInfo,
  CatalogApp,
  InstallPhase,
  InstallProgressPayload,
  InstalledAppInfo,
  InstalledScanResult,
  ReminderSettings,
  SafetyAuditReport,
  ThemePreference,
  UiConfig,
  UpdateMode,
  UpdatePrefs,
  UpdateSchedule,
  WingetSearchResult,
  WingetStatus,
} from '../types/catalog';
import type { ShareAppRef, SharedPackPayload } from '../utils/shareCodec';

async function notifyInstallFailureInBackground(name: string, message: string): Promise<void> {
  try {
    const window = getCurrentWindow();
    const [visible, focused] = await Promise.all([window.isVisible(), window.isFocused()]);
    if (visible && focused) return;
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === 'granted';
    if (granted) await sendNotification({ title: `${name} update failed`, body: message });
  } catch {
    // Notifications are best-effort and must never interrupt the install queue.
  }
}

const catalogMap = new Map<string, CatalogApp>(
  (catalogData as CatalogApp[]).map(app => [app.id, app])
);
const OPEN_APP_DEBOUNCE_MS = 1500;
const openingApps = new Set<string>();
const lastOpenAttemptAt = new Map<string, number>();
let pendingInstalledScanTimer: ReturnType<typeof setTimeout> | null = null;

const OFFLINE_UPDATE_ERROR = 'Cannot check for updates: No internet connection';
const OFFLINE_INSTALL_ERROR = 'No internet connection — check your Wi-Fi and try again';
let updateNotificationInFlight = false;

export function beginUpdateNotification(): boolean {
  if (updateNotificationInFlight) return false;
  updateNotificationInFlight = true;
  return true;
}

export function endUpdateNotification(): void {
  updateNotificationInFlight = false;
}

function isNetworkUnavailable(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /network|offline|internet|connection|dns|timed out|failed to fetch|could not resolve|no route to host|source.{0,80}(unavailable|connect|failed|error)|failed.{0,80}(source|connect|network)/i.test(message);
}

function normalizedAppName(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(microsoft|google|adobe|openai)[\s._-]+/, '')
    .replace(/[^a-z0-9]/g, '');
}

/** The bundled, curated catalog — the offline fallback. */
export const CURATED_CATALOG: CatalogApp[] = catalogData as CatalogApp[];

/** Default hosted generated catalog (Stage 3). Fetched silently in the
 *  background, throttled, and cached separately from the custom source. */
// TODO(catalog): this URL was provided by the user; if GetX ever needs a
// different default host, update it here and in the Settings copy.
export const DEFAULT_CATALOG_URL = 'https://getxcat.netlify.app/catalog.generated.json';

/** Minimum time between automatic background fetches of a remote source. */
const CATALOG_REFETCH_THROTTLE_MS = 6 * 60 * 60 * 1000;

/** Catalog origins in merge priority order (earlier wins on conflicts). */
type CatalogOrigin = 'built-in' | 'default' | 'custom';

const VALID_CATEGORIES: ReadonlySet<AppCategory> = new Set([
  'Browsers',
  'Windows Tweaks',
  'Media & Video',
  'Privacy',
  'Utilities',
  'AI & ML',
  'Other',
  'WinGet',
] as AppCategory[]);

const MAX_GENERATED_APPS = 10000;

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function deriveInitial(name: string): string {
  return (
    name
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0]?.toUpperCase() ?? '')
      .join('') || 'AP'
  );
}

/** Fields a remote catalog entry may not set: only the bundled curated
 *  catalog is trusted for direct installer/ZIP downloads. */
const FORBIDDEN_ENTRY_FIELDS = [
  'downloadUrl',
  'download_url',
  'installerUrl',
  'installer_url',
  'installerUrlX64',
  'installerUrlArm64',
  'portableUrl',
  'portable_url',
  'zipUrl',
  'zip_url',
] as const;

/**
 * Coerces one raw generated-catalog entry into a full CatalogApp, filling
 * every required curated field with a safe default so existing consumers
 * (cards, detail view, install queue) work unchanged. Returns null for
 * entries that are unusable or rejected by the safety rules: missing
 * id/name/wingetId, non-winget install methods, or entries trying to supply
 * installer/ZIP URLs (generated apps install only via their wingetId).
 */
function normalizeGeneratedApp(raw: unknown, origin: CatalogOrigin): CatalogApp | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const id = asString(r.id);
  const name = asString(r.name);
  const wingetId = asString(r.wingetId);
  if (!id || !name || !wingetId) return null;
  // Safety: generated apps install only through winget by their wingetId.
  if (typeof r.installMethod === 'string' && r.installMethod !== 'winget') {
    console.warn(`[catalog] rejecting ${id}: installMethod "${r.installMethod}" is not winget`);
    return null;
  }
  for (const field of FORBIDDEN_ENTRY_FIELDS) {
    const value = r[field];
    if (typeof value === 'string' && value.trim() !== '') {
      console.warn(`[catalog] rejecting ${id}: forbidden field "${field}" (installer URLs are only trusted from the built-in catalog)`);
      return null;
    }
  }

  const description = asString(r.description);
  const tagline =
    asString(r.tagline) ??
    (description ? description.slice(0, 90) : undefined) ??
    name;
  const latestVersion = asString(r.latestVersion) ?? asString(r.version);
  const category = asString(r.category);
  const tags = Array.isArray(r.tags)
    ? r.tags.filter((t): t is string => typeof t === 'string')
    : undefined;

  return {
    id,
    name,
    publisher: asString(r.publisher) ?? '',
    category:
      category && VALID_CATEGORIES.has(category as AppCategory)
        ? (category as AppCategory)
        : 'Other',
    tagline,
    version: latestVersion ?? '',
    storeVersion: null,
    storeVersionsBehind: 0,
    storeNote: '',
    downloadCount: typeof r.downloadCount === 'number' ? r.downloadCount : 0,
    downloadLabel: asString(r.downloadLabel) ?? '',
    sha256: asString(r.sha256) ?? '',
    safetyStatus: 'Safe',
    safetySummary: asString(r.safetySummary) ?? '',
    arch: asString(r.arch) ?? '',
    accentColor: asString(r.accentColor) ?? 'rgb(var(--icon-fallback))',
    iconInitial: asString(r.iconInitial) ?? deriveInitial(name),
    size: asString(r.size) ?? '',
    simpleIconSlug: asString(r.simpleIconSlug) ?? null,
    installMethod: 'winget',
    wingetId,
    launchExe: asString(r.launchExe) ?? '',
    homepage: asString(r.homepage),
    description,
    license: asString(r.license),
    tags,
    latestVersion,
    updatedAt: asString(r.updatedAt),
    // Stage 3b: download history passthrough. A missing or malformed field
    // never rejects the entry — it is simply not shown.
    downloadSnapshots: Array.isArray(r.downloadSnapshots)
      ? r.downloadSnapshots
          .filter(
            (s): s is { date: string; count: number } =>
              typeof s === 'object' &&
              s !== null &&
              typeof (s as { date?: unknown }).date === 'string' &&
              typeof (s as { count?: unknown }).count === 'number'
          )
          .map(s => ({ date: s.date, count: s.count }))
      : undefined,
    weeklyDelta:
      typeof r.weeklyDelta === 'number'
        ? r.weeklyDelta
        : r.weeklyDelta === null
          ? null
          : undefined,
    source: origin,
  };
}

/** Normalizes a raw array, skipping (and logging) unusable entries. */
function normalizeCatalogArray(payload: unknown, origin: CatalogOrigin): CatalogApp[] {
  if (!Array.isArray(payload)) return [];
  const apps: CatalogApp[] = [];
  let rejected = 0;
  for (const raw of payload) {
    const app = normalizeGeneratedApp(raw, origin);
    if (app) apps.push(app);
    else rejected += 1;
  }
  if (rejected > 0) {
    console.warn(`[catalog] ${origin}: skipped ${rejected} invalid or unsafe entr${rejected === 1 ? 'y' : 'ies'}`);
  }
  return apps;
}

/**
 * Validates a parsed remote catalog payload and normalizes its entries for
 * one source. Throws with a descriptive message on anything unusable so the
 * caller keeps that source's cache (or the built-in catalog).
 */
export function parseGeneratedCatalog(payload: unknown, origin: CatalogOrigin): CatalogApp[] {
  if (!Array.isArray(payload)) {
    throw new Error('Remote catalog is invalid: expected a JSON array of app objects');
  }
  if (payload.length > MAX_GENERATED_APPS) {
    throw new Error(`Remote catalog is invalid: more than ${MAX_GENERATED_APPS} entries`);
  }
  const apps = normalizeCatalogArray(payload, origin);
  if (apps.length === 0) {
    throw new Error('Remote catalog is invalid: no usable app entries (need id, name, wingetId)');
  }
  return apps;
}

/** The built-in generated snapshot bundled with the app. May be empty; it
 *  never invalidates the catalog (unlike remote sources). */
const BUILTIN_GENERATED: CatalogApp[] = normalizeCatalogArray(
  generatedBundledData,
  'built-in'
);

/** Built-in source: curated + bundled generated, merged curated-first. */
export const BUILTIN_CATALOG: CatalogApp[] = mergeCatalogs(CURATED_CATALOG, BUILTIN_GENERATED);

/** Persists the whole `ui` section of audit_state.json (read-modify-write on
 *  the Rust side keeps every other section intact). */
async function persistUiConfig(s: {
  theme: ThemePreference;
  onboardingCompleted: boolean;
  showSystemComponents: boolean;
  remoteCatalogUrl: string;
  customCatalogUrl: string;
  defaultCatalogEnabled: boolean;
}) {
  try {
    await invoke<UiConfig>('save_ui_config', { config: s });
  } catch {
    // Ignore outside Tauri webview
  }
}

/**
 * Merges generated apps behind the curated ones. Curated entries win on
 * conflicts (by catalog id and by wingetId), and generated duplicates are
 * dropped so winget search de-duplication stays exact.
 */
export function mergeCatalogs(curated: CatalogApp[], generated: CatalogApp[]): CatalogApp[] {
  const curatedIds = new Set(curated.map(a => a.id.toLowerCase()));
  const curatedWingetIds = new Set(
    curated.map(a => a.wingetId?.toLowerCase()).filter((w): w is string => Boolean(w))
  );
  const seenIds = new Set<string>();
  const seenWingetIds = new Set<string>();
  const extras: CatalogApp[] = [];
  for (const app of generated) {
    const idKey = app.id.toLowerCase();
    const wingetKey = app.wingetId?.toLowerCase();
    if (curatedIds.has(idKey) || (wingetKey && curatedWingetIds.has(wingetKey))) continue;
    if (seenIds.has(idKey) || (wingetKey && seenWingetIds.has(wingetKey))) continue;
    seenIds.add(idKey);
    if (wingetKey) seenWingetIds.add(wingetKey);
    extras.push(app);
  }
  return [...curated, ...extras];
}

export type NavSection = 'dashboard' | 'discover' | 'packs' | 'updates' | 'installed' | 'settings';

export interface ToastItem {
  id: string;
  message: string;
  type: 'error' | 'info';
  appId?: string;
  appName?: string;
  wingetName?: string;
  wingetSource?: string | null;
  retryKind?: 'install' | 'upgrade' | 'winget_package';
}

export interface QueueJob {
  appId: string;
  kind: 'install' | 'upgrade' | 'winget_package';
  name?: string;
  wingetId?: string;
  source?: string | null;
}

export interface BatchItem {
  appId: string;
  wingetId?: string;
  name?: string;
}

export interface BatchSummaryItem {
  appId: string;
  name: string;
  error?: string;
}

/**
 * Tracks a batch update/uninstall run: per-app outcomes, overall progress and
 * the final summary shown in a dismissible banner. `auto` marks batches the
 * background scanner started (which get one summary notification instead of
 * per-app notifications).
 */
export interface BatchSummary {
  kind: 'update' | 'uninstall';
  auto: boolean;
  running: boolean;
  total: number;
  completed: number;
  pending: string[];
  names: Record<string, string>;
  currentName: string | null;
  succeeded: BatchSummaryItem[];
  failed: BatchSummaryItem[];
  skipped: BatchSummaryItem[];
  /** For auto batches: appId -> version that was current when enqueued. */
  autoVersions?: Record<string, string>;
}

export const DEFAULT_UPDATE_PREFS: UpdatePrefs = {
  schedule: 'onLaunch',
  defaultMode: 'notify',
  lastAutoScanAt: null,
  lastNotifyAt: null,
  perApp: {},
  notifiedUpdates: {},
  autoUpdateAttempts: {},
};

/** Per-app override wins over the global default. */
export function resolveUpdateMode(prefs: UpdatePrefs, appId: string): UpdateMode {
  return prefs.perApp[appId] ?? prefs.defaultMode;
}

export const UPDATE_MODE_LABELS: Record<UpdateMode, string> = {
  notify: 'Notify only',
  autoUpdate: 'Auto-update',
  never: 'Never update',
};

type BatchOutcome = 'succeeded' | 'failed' | 'skipped';

function applyBatchOutcome(
  summary: BatchSummary,
  appId: string,
  outcome: BatchOutcome,
  error?: string
): BatchSummary {
  const name = summary.names[appId] ?? appId;
  const pending = summary.pending.filter(id => id !== appId);
  const next: BatchSummary = {
    ...summary,
    pending,
    completed: summary.completed + 1,
    succeeded:
      outcome === 'succeeded'
        ? [...summary.succeeded, { appId, name }]
        : summary.succeeded,
    failed:
      outcome === 'failed'
        ? [...summary.failed, { appId, name, error }]
        : summary.failed,
    skipped:
      outcome === 'skipped'
        ? [...summary.skipped, { appId, name }]
        : summary.skipped,
  };
  if (pending.length === 0) next.running = false;
  return next;
}

export function buildCatalogItemFromWinget(pkg: WingetSearchResult): CatalogApp {
  const publisher = pkg.id.includes('.') ? pkg.id.split('.')[0] : pkg.source || 'WinGet';
  const initials =
    pkg.name
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0]?.toUpperCase() ?? '')
      .join('') || 'WG';

  return {
    id: pkg.id,
    name: pkg.name,
    publisher,
    category: 'WinGet',
    tagline: 'WinGet repository package',
    description: `Community-maintained Windows Package Manager (WinGet) package for ${pkg.name} (${pkg.id}).`,
    version: pkg.version || 'Latest',
    storeVersion: null,
    storeVersionsBehind: 0,
    storeNote: 'Direct WinGet repository package — not a curated GetX bundle.',
    downloadCount: 0,
    downloadLabel: pkg.source || 'WinGet',
    sha256: 'Verified by WinGet manifest at install time',
    safetyStatus: 'Safe',
    safetySummary: 'Manifest sourced directly from the official WinGet repository.',
    arch: 'x64',
    accentColor: '#27272A',
    iconInitial: initials,
    size: 'Dynamic',
    simpleIconSlug: null,
    installMethod: 'winget',
    wingetId: pkg.id,
    launchExe: `${pkg.id.split('.').pop() ?? pkg.name}.exe`,
    isWingetResult: true,
  };
}

interface InstallState {
  activeNav: NavSection;
  searchQuery: string;
  selectedCategory: AppCategory | 'All';
  selectedApp: CatalogApp | null;

  phases: Record<string, InstallPhase>;
  progress: Record<string, number>;
  messages: Record<string, string>;
  installedApps: Record<string, InstalledAppInfo>;
  updates: Record<string, AppUpdateInfo>;
  wingetMeta: Record<string, CatalogApp>;
  wingetStatus: WingetStatus | null;
  wingetBannerDismissed: boolean;
  scanningInstalled: boolean;
  scanError: string | null;
  checkingUpdates: boolean;
  updatesError: string | null;
  lastUpdateCheckAt: number | null;
  reminderSettings: ReminderSettings | null;
  safetyAudit: SafetyAuditReport | null;
  scanningAudit: boolean;
  shareModal: { title: string; apps: ShareAppRef[]; isSingleApp?: boolean } | null;
  pcCloneOpen: boolean;
  importModal: { open: boolean; payload: SharedPackPayload | null };
  aiConfig: AiConfig | null;
  aiConfigError: string | null;
  aiSettingsOpen: boolean;
  aiAnalysisCache: Record<string, AiAppAnalysis>;
  theme: ThemePreference;
  onboardingCompleted: boolean;
  onboardingOpen: boolean;
  /** Installed list "Show system components" toggle (persisted, off default). */
  showSystemComponents: boolean;
  /** Built-in + default + custom catalogs, merged (earlier source wins). */
  mergedCatalog: CatalogApp[];
  /** Legacy single remote catalog URL — Stage 3 migration only, then ''. */
  remoteCatalogUrl: string;
  /** Default hosted generated catalog (apps + fetch bookkeeping). */
  defaultCatalog: CatalogApp[];
  defaultCatalogEnabled: boolean;
  defaultCatalogLastRefreshed: number | null;
  /** Optional user-entered remote catalog (apps + fetch bookkeeping). */
  customCatalog: CatalogApp[];
  customCatalogUrl: string;
  customCatalogLastRefreshed: number | null;
  catalogRefreshing: boolean;
  initialized: boolean;
  /// True once get_ui_config has resolved in initialize(); the onboarding
  /// auto-open must wait for this so a not-yet-loaded flag (default false)
  /// does not pop the guide on every launch.
  uiConfigLoaded: boolean;
  updatePrefs: UpdatePrefs;
  updatePrefsLoaded: boolean;
  batchSummary: BatchSummary | null;
  queue: QueueJob[];
  activeJob: QueueJob | null;
  toasts: ToastItem[];

  setActiveNav: (nav: NavSection) => void;
  setSearchQuery: (q: string) => void;
  setSelectedCategory: (cat: AppCategory | 'All') => void;
  setSelectedApp: (app: CatalogApp | null) => void;
  openWingetResultDetail: (pkg: WingetSearchResult) => void;
  resetDiscover: () => void;

  initialize: () => Promise<void>;
  setTheme: (theme: ThemePreference) => Promise<void>;
  setShowSystemComponents: (show: boolean) => Promise<void>;
  setCustomCatalogUrl: (url: string) => Promise<void>;
  setDefaultCatalogEnabled: (enabled: boolean) => Promise<void>;
  /** Internal: fetch+validate+cache one remote source ('default' | 'custom'). */
  fetchCatalogSource: (
    source: 'default' | 'custom',
    opts?: { silent?: boolean; force?: boolean }
  ) => Promise<boolean>;
  /** Internal: merge one source's persisted cache (if valid). */
  loadCachedCatalog: (source: 'default' | 'custom') => Promise<void>;
  refreshCatalog: (opts?: { silent?: boolean }) => Promise<boolean>;
  completeOnboarding: () => Promise<void>;
  setOnboardingOpen: (open: boolean) => void;
  dismissWingetBanner: () => void;
  dismissToast: (id: string) => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;

  scanInstalledApps: () => Promise<void>;
  checkUpdates: (opts?: { force?: boolean; notify?: boolean }) => Promise<boolean>;
  loadAuditData: () => Promise<void>;
  saveReminderSettings: (settings: ReminderSettings) => Promise<void>;
  runSafetyAudit: () => Promise<SafetyAuditReport | null>;
  openShareModal: (title: string, apps: ShareAppRef[], isSingleApp?: boolean) => void;
  closeShareModal: () => void;
  setPcCloneOpen: (open: boolean) => void;
  openImportModal: (payload?: SharedPackPayload | null) => void;
  closeImportModal: () => void;
  loadAiConfig: () => Promise<void>;
  saveAiConfig: (config: AiConfig) => Promise<void>;
  setAiSettingsOpen: (open: boolean) => void;
  setAiAnalysisCache: (key: string, analysis: AiAppAnalysis) => void;
  startInstall: (appId: string) => void;
  startWingetInstall: (wingetId: string, name: string, source?: string | null) => void;
  enqueuePack: (appIds: string[]) => void;
  upgradeApp: (appId: string, wingetId?: string, name?: string) => void;
  updateAll: () => void;
  updateSelected: (items: BatchItem[]) => void;
  enqueueAutoUpdates: (items: BatchItem[], versions: Record<string, string>) => void;
  uninstallSelected: (items: BatchItem[]) => Promise<void>;
  dismissBatchSummary: () => void;
  isQueueIdle: () => boolean;
  loadUpdatePrefs: () => Promise<void>;
  setUpdateSchedule: (schedule: UpdateSchedule) => Promise<void>;
  setGlobalUpdateMode: (mode: UpdateMode) => Promise<void>;
  setAppUpdateMode: (appId: string, mode: UpdateMode | null) => Promise<void>;
  removeAppUpdateModes: (appIds: string[]) => Promise<void>;
  recordAutoUpdateFailure: (appId: string, version: string) => Promise<void>;
  clearAutoUpdateFailure: (appId: string) => Promise<void>;
  markUpdatesNotified: (versions: Record<string, string>) => Promise<void>;
  recordAutoScan: () => Promise<void>;
  /** Stamps the notification throttle (lastNotifyAt) after a notification fires. */
  recordUpdateNotify: () => Promise<void>;
  cancelInstall: (appId: string) => Promise<void>;
  openApp: (appId: string, wingetId?: string, name?: string) => Promise<void>;
  uninstallApp: (appId: string, wingetId?: string, name?: string) => Promise<void>;
  resetInstall: (appId: string) => void;
}

function reconcileInstalledCatalogPhases(
  state: Pick<InstallState, 'installedApps' | 'phases'>,
  catalog: CatalogApp[]
): Record<string, InstallPhase> {
  const installedIds = new Set<string>();
  const installedWingetIds = new Set<string>();
  for (const installed of Object.values(state.installedApps)) {
    installedIds.add(installed.appId.toLowerCase());
    if (installed.catalogId) installedIds.add(installed.catalogId.toLowerCase());
    if (installed.id && !installed.id.toLowerCase().startsWith('local:')) {
      installedWingetIds.add(installed.id.toLowerCase());
    }
  }

  const phases = { ...state.phases };
  const catalogNames = new Map<string, CatalogApp[]>();
  for (const app of catalog) {
    const key = normalizedAppName(app.name);
    if (!key) continue;
    const matches = catalogNames.get(key) ?? [];
    matches.push(app);
    catalogNames.set(key, matches);
  }
  const installedNames = new Set(
    Object.values(state.installedApps)
      .map(installed => normalizedAppName(installed.name))
      .filter(Boolean)
  );
  for (const app of catalog) {
    const appNameKey = normalizedAppName(app.name);
    const phase = phases[app.id];
    const isRunning = phase === 'queued' || phase === 'downloading' || phase === 'verifying' || phase === 'installing';
    if (
      !isRunning && (
        installedIds.has(app.id.toLowerCase()) ||
        Boolean(app.wingetId && installedWingetIds.has(app.wingetId.toLowerCase())) ||
        (catalogNames.get(appNameKey)?.length === 1 && installedNames.has(appNameKey))
      )
    ) {
      phases[app.id] = 'done';
    }
  }
  return phases;
}

function mergedCatalogPatch(
  state: Pick<InstallState, 'installedApps' | 'phases'>,
  defaultCatalog: CatalogApp[],
  customCatalog: CatalogApp[]
): Pick<InstallState, 'mergedCatalog' | 'phases'> {
  const mergedCatalog = mergeCatalogs(BUILTIN_CATALOG, [...defaultCatalog, ...customCatalog]);
  return {
    mergedCatalog,
    phases: reconcileInstalledCatalogPhases(state, mergedCatalog),
  };
}

let unlistenProgress: UnlistenFn | null = null;

function mapStageToPhase(stage: string): InstallPhase {
  switch (stage) {
    case 'downloading':
      return 'downloading';
    case 'verifying':
      return 'verifying';
    case 'installing':
      return 'installing';
    case 'done':
      return 'done';
    case 'cancelled':
      return 'idle';
    case 'error':
      return 'error';
    default:
      return 'installing';
  }
}

export const useInstallStore = create<InstallState>((set, get) => {
  function scheduleInstalledScanAfterInstall() {
    if (pendingInstalledScanTimer) clearTimeout(pendingInstalledScanTimer);
    const runWhenIdle = (delayMs: number) => {
      pendingInstalledScanTimer = setTimeout(() => {
        pendingInstalledScanTimer = null;
        const state = get();
        if (state.activeJob || state.queue.length > 0 || state.scanningInstalled) {
          runWhenIdle(300);
          return;
        }
        void get().scanInstalledApps();
      }, delayMs);
    };
    runWhenIdle(1000);
  }

  function queueIdle(): boolean {
    const s = get();
    return s.activeJob === null && s.queue.length === 0 && !(s.batchSummary?.running ?? false);
  }

  /**
   * Records a queue job's outcome into the running batch (if any) and keeps
   * the auto-update retry bookkeeping in sync: a failed auto-update counts
   * one attempt per version (max two: initial try + one retry), a success
   * clears the app's attempt history.
   */
  function noteBatchJobOutcome(appId: string, outcome: BatchOutcome, error?: string) {
    const batch = get().batchSummary;
    if (!batch || !batch.running || !batch.pending.includes(appId)) return;

    const next = applyBatchOutcome(batch, appId, outcome, error);
    set({ batchSummary: next });

    if (batch.auto) {
      if (outcome === 'failed' && batch.autoVersions?.[appId]) {
        void get().recordAutoUpdateFailure(appId, batch.autoVersions[appId]);
      } else if (outcome === 'succeeded') {
        void get().clearAutoUpdateFailure(appId);
      }
    }

    if (!next.running) {
      const kind = batch.kind === 'uninstall' ? 'uninstalled' : 'updated';
      const parts = [`${next.succeeded.length} ${kind}`];
      if (next.failed.length > 0) parts.push(`${next.failed.length} failed`);
      if (next.skipped.length > 0) parts.push(`${next.skipped.length} skipped`);
      get().pushToast({
        message: `${batch.auto ? 'Auto-update finished' : 'Batch finished'}: ${parts.join(', ')}.`,
        type: next.failed.length > 0 ? 'error' : 'info',
      });
    }
  }

  async function runNextInQueue() {
    const state = get();
    if (state.activeJob || state.queue.length === 0) return;

    const [nextJob, ...rest] = state.queue;
    set(s => ({
      activeJob: nextJob,
      queue: rest,
      phases: { ...s.phases, [nextJob.appId]: 'downloading' },
      progress: { ...s.progress, [nextJob.appId]: 0 },
      messages: { ...s.messages, [nextJob.appId]: 'Starting...' },
    }));

    let cmd: string;
    let args: Record<string, unknown>;
    if (nextJob.kind === 'upgrade') {
      cmd = 'upgrade_app';
      args = {
        appId: nextJob.appId,
        wingetId: nextJob.wingetId ?? null,
        name: nextJob.name ?? null,
      };
    } else if (nextJob.kind === 'winget_package') {
      cmd = 'install_winget_package';
      args = {
        wingetId: nextJob.appId,
        name: nextJob.name ?? nextJob.appId,
        source: nextJob.source === 'winget' || nextJob.source === 'msstore' ? nextJob.source : null,
      };
    } else if (catalogMap.has(nextJob.appId)) {
      cmd = 'install_app';
      args = { appId: nextJob.appId };
    } else {
      // Generated/remote catalog apps install only via their wingetId.
      const mergedApp = get().mergedCatalog.find(a => a.id === nextJob.appId);
      if (mergedApp?.wingetId) {
        cmd = 'install_winget_package';
        args = {
          wingetId: mergedApp.wingetId,
          name: mergedApp.name,
          appId: mergedApp.id,
        };
      } else {
        cmd = 'install_app';
        args = { appId: nextJob.appId };
      }
    }

    try {
      await invoke(cmd, args);
      const catalogApp =
        catalogMap.get(nextJob.appId) ??
        get().mergedCatalog.find(a => a.id === nextJob.appId) ??
        get().wingetMeta[nextJob.appId];

      const successName =
        nextJob.name ??
        catalogApp?.name ??
        get().installedApps[nextJob.appId]?.name ??
        nextJob.appId;

      set(s => {
        const nextUpdates = { ...s.updates };
        delete nextUpdates[nextJob.appId];

        const existingInstalled = s.installedApps[nextJob.appId];
        const isPortable = catalogApp?.installMethod === 'portable_zip';
        const nextInstalled: InstalledAppInfo = {
          appId: nextJob.appId,
          id: catalogApp?.wingetId ?? existingInstalled?.id ?? nextJob.appId,
          name: nextJob.name ?? catalogApp?.name ?? existingInstalled?.name ?? nextJob.appId,
          installedVersion:
            s.updates[nextJob.appId]?.availableVersion ??
            catalogApp?.version ??
            existingInstalled?.installedVersion ??
            'Installed',
          installMethod:
            catalogApp?.installMethod ?? existingInstalled?.installMethod ?? 'winget',
          source: isPortable
            ? 'GetX Portable'
            : existingInstalled?.source ?? 'winget',
          isCurated: Boolean(catalogMap.get(nextJob.appId)),
          isPortable,
          availableVersion: '',
          catalogId:
            catalogApp && !catalogApp.isWingetResult
              ? catalogApp.id
              : existingInstalled?.catalogId ?? null,
          matchedBy: existingInstalled?.matchedBy ?? null,
          isSystem: existingInstalled?.isSystem ?? false,
        };

        return {
          activeJob: null,
          phases: { ...s.phases, [nextJob.appId]: 'done' },
          progress: { ...s.progress, [nextJob.appId]: 100 },
          installedApps: { ...s.installedApps, [nextJob.appId]: nextInstalled },
          updates: nextUpdates,
        };
      });

      // Subtle completion feedback so a finished install/update never just
      // silently disappears from the floating progress card.
      get().pushToast({
        message:
          nextJob.kind === 'upgrade'
            ? `${successName} updated`
            : `${successName} installed`,
        type: 'info',
      });

      noteBatchJobOutcome(nextJob.appId, 'succeeded');
      scheduleInstalledScanAfterInstall();
    } catch (err) {
      const rawErrMsg = typeof err === 'string' ? err : String(err);
      const networkError = isNetworkUnavailable(err);
      const errMsg = networkError ? OFFLINE_INSTALL_ERROR : rawErrMsg;
      if (networkError) set({ updatesError: OFFLINE_UPDATE_ERROR });
      const wasUserCancelled =
        rawErrMsg === 'Installation cancelled' && get().phases[nextJob.appId] !== 'error';
      const alreadyErroredViaEvent = get().phases[nextJob.appId] === 'error';

      set(s => ({
        activeJob: null,
        phases: {
          ...s.phases,
          [nextJob.appId]: wasUserCancelled ? 'idle' : 'error',
        },
        progress: { ...s.progress, [nextJob.appId]: 0 },
        messages: { ...s.messages, [nextJob.appId]: wasUserCancelled ? '' : errMsg },
      }));

      if (
        !wasUserCancelled &&
        (!alreadyErroredViaEvent || networkError) &&
        !(networkError && get().toasts.some(toast => toast.message === errMsg))
      ) {
        const appName =
          nextJob.name ??
          catalogMap.get(nextJob.appId)?.name ??
          get().mergedCatalog.find(a => a.id === nextJob.appId)?.name ??
          get().wingetMeta[nextJob.appId]?.name ??
          nextJob.appId;
        get().pushToast({
          message: errMsg,
          type: 'error',
          appId: nextJob.appId,
          appName,
          wingetName: nextJob.kind === 'winget_package' ? appName : undefined,
          wingetSource: nextJob.kind === 'winget_package' ? nextJob.source : undefined,
          retryKind: nextJob.kind,
        });
      }

      const failedBatch = get().batchSummary;
      if (!wasUserCancelled && !failedBatch?.running) {
        const failedAppName =
          nextJob.name ?? catalogMap.get(nextJob.appId)?.name ?? nextJob.appId;
        void notifyInstallFailureInBackground(failedAppName, errMsg);
      }

      noteBatchJobOutcome(
        nextJob.appId,
        wasUserCancelled ? 'skipped' : 'failed',
        wasUserCancelled ? undefined : errMsg
      );
    } finally {
      void runNextInQueue();
    }
  }

  function enqueueJob(job: QueueJob) {
    const state = get();
    // While a batch uninstall is running, no new install/update work may be
    // queued (the uninstall loop must not race a concurrent upgrade).
    if (state.batchSummary?.running && state.batchSummary.kind === 'uninstall') {
      get().pushToast({
        message: 'A batch uninstall is running — wait for it to finish first.',
        type: 'error',
      });
      return;
    }
    const currentPhase = state.phases[job.appId];
    if (
      currentPhase === 'queued' ||
      currentPhase === 'downloading' ||
      currentPhase === 'verifying' ||
      currentPhase === 'installing'
    ) {
      return;
    }
    if ((job.kind === 'install' || job.kind === 'winget_package') && currentPhase === 'done') {
      return;
    }

    set(s => ({
      phases: { ...s.phases, [job.appId]: 'queued' },
      progress: { ...s.progress, [job.appId]: 0 },
      messages: { ...s.messages, [job.appId]: 'Queued' },
      queue: [...s.queue, job],
    }));

    void runNextInQueue();
  }

  return {
    activeNav: 'discover',
    searchQuery: '',
    selectedCategory: 'All',
    selectedApp: null,

    phases: {},
    progress: {},
    messages: {},
    installedApps: {},
    updates: {},
    wingetMeta: {},
    wingetStatus: null,
    wingetBannerDismissed: false,
    scanningInstalled: false,
    scanError: null,
    checkingUpdates: false,
    updatesError: null,
    lastUpdateCheckAt: null,
    reminderSettings: null,
    safetyAudit: null,
    scanningAudit: false,
    shareModal: null,
    pcCloneOpen: false,
    importModal: { open: false, payload: null },
    aiConfig: null,
    aiConfigError: null,
    aiSettingsOpen: false,
    aiAnalysisCache: {},
    theme: 'system',
    onboardingCompleted: false,
    onboardingOpen: false,
    showSystemComponents: false,
    mergedCatalog: BUILTIN_CATALOG,
    remoteCatalogUrl: '',
    defaultCatalog: [],
    defaultCatalogEnabled: true,
    defaultCatalogLastRefreshed: null,
    customCatalog: [],
    customCatalogUrl: '',
    customCatalogLastRefreshed: null,
    catalogRefreshing: false,
    initialized: false,
    uiConfigLoaded: false,
    updatePrefs: DEFAULT_UPDATE_PREFS,
    updatePrefsLoaded: false,
    batchSummary: null,
    queue: [],
    activeJob: null,
    toasts: [],

    setActiveNav: (nav: NavSection) => set({ activeNav: nav }),
    setSearchQuery: (q: string) => set({ searchQuery: q }),
    setSelectedCategory: (cat: AppCategory | 'All') => set({ selectedCategory: cat }),
    setSelectedApp: (app: CatalogApp | null) => set({ selectedApp: app }),

    openWingetResultDetail: (pkg: WingetSearchResult) => {
      const item = buildCatalogItemFromWinget(pkg);
      set(s => ({
        activeNav: 'discover',
        selectedApp: item,
        wingetMeta: { ...s.wingetMeta, [pkg.id]: item },
      }));
    },

    resetDiscover: () =>
      set({
        activeNav: 'discover',
        searchQuery: '',
        selectedCategory: 'All',
        selectedApp: null,
      }),

    openShareModal: (title, apps, isSingleApp = false) =>
      set({ shareModal: { title, apps, isSingleApp } }),
    closeShareModal: () => set({ shareModal: null }),
    setPcCloneOpen: (open: boolean) => set({ pcCloneOpen: open }),
    openImportModal: (payload = null) => set({ importModal: { open: true, payload } }),
    closeImportModal: () => set({ importModal: { open: false, payload: null } }),

    loadAiConfig: async () => {
      try {
        const [cfg, healthErr] = await Promise.all([
          invoke<AiConfig>('get_ai_config'),
          invoke<string | null>('check_ai_config_health'),
        ]);
        set({ aiConfig: cfg, aiConfigError: healthErr });
      } catch {
        // Ignore outside Tauri
      }
    },

    saveAiConfig: async (config: AiConfig) => {
      const saved = await invoke<AiConfig>('save_ai_config', { config });
      const healthErr = await invoke<string | null>('check_ai_config_health').catch(() => null);
      set({ aiConfig: saved, aiConfigError: healthErr });
    },

    setAiSettingsOpen: (open: boolean) => set({ aiSettingsOpen: open }),

    setTheme: async (theme: ThemePreference) => {
      applyTheme(theme);
      set({ theme });
      await persistUiConfig(get());
    },

    setShowSystemComponents: async (show: boolean) => {
      set({ showSystemComponents: show });
      await persistUiConfig(get());
    },

    setCustomCatalogUrl: async (url: string) => {
      const trimmed = url.trim();
      set({ customCatalogUrl: trimmed });
      await persistUiConfig(get());
      if (!trimmed) {
        // Remove: drop the custom apps immediately; the stale cache file on
        // disk is simply never read again unless the same URL returns.
        set(s => ({
          customCatalog: [],
          customCatalogLastRefreshed: null,
          ...mergedCatalogPatch(s, s.defaultCatalog, []),
        }));
        return;
      }
      // User-entered URL: fetch right away (not throttled, errors surfaced).
      await get().fetchCatalogSource('custom', { silent: false });
    },

    setDefaultCatalogEnabled: async (enabled: boolean) => {
      set({ defaultCatalogEnabled: enabled });
      await persistUiConfig(get());
      if (!enabled) {
        // Unmerge the default source but keep its cache for re-enabling.
        set(s => ({
          defaultCatalog: [],
          ...mergedCatalogPatch(s, [], s.customCatalog),
        }));
        return;
      }
      // Re-enable: restore the cached copy first (if valid), then refresh.
      await get().loadCachedCatalog('default');
      void get().fetchCatalogSource('default', { silent: true });
    },

    /** Fetches, validates and caches ONE remote source. A failure here never
     *  touches the other source: its cached apps (or none) stay merged and
     *  the built-in catalog keeps the app working. */
    fetchCatalogSource: async (source, opts) => {
      if (source === 'default' && !get().defaultCatalogEnabled) return false;
      const url = source === 'default' ? DEFAULT_CATALOG_URL : get().customCatalogUrl;
      if (!url) return false;
      try {
        const body = await invoke<string>('fetch_remote_catalog', { url });
        // Validate fully before replacing this source's cache or apps.
        const apps = parseGeneratedCatalog(JSON.parse(body), source);
        const fetchedAt = Date.now();
        await invoke('write_remote_catalog_cache', { source, cache: { url, fetchedAt, apps } });
        set(
          source === 'default'
            ? (s: InstallState) => ({
                defaultCatalog: apps,
                defaultCatalogLastRefreshed: fetchedAt,
                ...mergedCatalogPatch(s, apps, s.customCatalog),
              })
            : (s: InstallState) => ({
                customCatalog: apps,
                customCatalogLastRefreshed: fetchedAt,
                ...mergedCatalogPatch(s, s.defaultCatalog, apps),
              })
        );
        return true;
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        console.warn(`[catalog] ${source} catalog refresh failed (keeping cached/built-in):`, msg);
        if (!opts?.silent) {
          get().pushToast({
            message: `${source === 'default' ? 'Default' : 'Custom'} catalog refresh failed: ${msg}`,
            type: 'error',
          });
        }
        return false;
      }
    },

    /** Loads one source's persisted cache into the merge. Invalid caches are
     *  logged and ignored — the built-in catalog remains. */
    loadCachedCatalog: async source => {
      if (source === 'custom' && !get().customCatalogUrl) return;
      if (source === 'default' && !get().defaultCatalogEnabled) return;
      try {
        const cache = await invoke<{
          url: string;
          fetchedAt: number;
          apps: unknown;
        } | null>('read_remote_catalog_cache', { source });
        const expectedUrl =
          source === 'default' ? DEFAULT_CATALOG_URL : get().customCatalogUrl;
        if (!cache?.apps || cache.url !== expectedUrl) return;
        const apps = parseGeneratedCatalog(cache.apps, source);
        set(
          source === 'default'
            ? (s: InstallState) => ({
                defaultCatalog: apps,
                defaultCatalogLastRefreshed: cache.fetchedAt,
                ...mergedCatalogPatch(s, apps, s.customCatalog),
              })
            : (s: InstallState) => ({
                customCatalog: apps,
                customCatalogLastRefreshed: cache.fetchedAt,
                ...mergedCatalogPatch(s, s.defaultCatalog, apps),
              })
        );
      } catch (err) {
        console.warn(`[catalog] cached ${source} catalog unusable:`, err);
      }
    },

    /** Refreshes all enabled remote sources; each is validated and cached
     *  independently, so one failure never affects the others. */
    refreshCatalog: async (opts?: { silent?: boolean }) => {
      const state = get();
      const targets: Array<'default' | 'custom'> = [];
      if (state.defaultCatalogEnabled) targets.push('default');
      if (state.customCatalogUrl) targets.push('custom');
      if (targets.length === 0 || state.catalogRefreshing) return false;
      set({ catalogRefreshing: true });
      try {
        const results = await Promise.all(
          targets.map(source => state.fetchCatalogSource(source, { silent: true, force: true }))
        );
        const failed = results.filter(ok => !ok).length;
        if (!opts?.silent) {
          if (failed === 0) {
            const counts = useInstallStore.getState();
            get().pushToast({
              message: `Catalog refreshed — ${counts.mergedCatalog.length} apps loaded.`,
              type: 'info',
            });
          } else {
            get().pushToast({
              message: `Catalog refresh: ${failed} of ${targets.length} source${targets.length === 1 ? '' : 's'} failed — keeping their cached apps.`,
              type: 'error',
            });
          }
        }
        return failed === 0;
      } finally {
        set({ catalogRefreshing: false });
      }
    },

    completeOnboarding: async () => {
      set({ onboardingCompleted: true, onboardingOpen: false });
      await persistUiConfig(get());
    },

    setOnboardingOpen: (open: boolean) => set({ onboardingOpen: open }),

    setAiAnalysisCache: (key: string, analysis: AiAppAnalysis) =>
      set(s => ({ aiAnalysisCache: { ...s.aiAnalysisCache, [key]: analysis } })),

    dismissWingetBanner: () => set({ wingetBannerDismissed: true }),

    dismissToast: (id: string) =>
      set(s => ({ toasts: s.toasts.filter(t => t.id !== id) })),

    pushToast: toast => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      set(s => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
      setTimeout(() => {
        get().dismissToast(id);
      }, 7000);
    },

    initialize: async () => {
      if (get().initialized) return;
      set({ initialized: true });

      if (!unlistenProgress) {
        try {
          unlistenProgress = await listen<InstallProgressPayload>(
            'install-progress',
            event => {
              const { appId, stage, progress, message } = event.payload;
              const phase = mapStageToPhase(stage);
              const prevPhase = get().phases[appId];

              set(s => ({
                phases: { ...s.phases, [appId]: phase },
                progress: { ...s.progress, [appId]: progress },
                messages: { ...s.messages, [appId]: message },
              }));

              if (stage === 'error' && prevPhase !== 'error' && message) {
                const active = get().activeJob;
                const appName =
                  active?.name ??
                  catalogMap.get(appId)?.name ??
                  get().wingetMeta[appId]?.name ??
                  appId;
                get().pushToast({
                  message,
                  type: 'error',
                  appId,
                  appName,
                  wingetName: active?.kind === 'winget_package' ? appName : undefined,
                  wingetSource: active?.kind === 'winget_package' ? active.source : undefined,
                  retryKind: active?.kind ?? 'install',
                });
              }
            }
          );
        } catch {
          // Running outside Tauri webview
        }
      }

      // Sync theme from the persisted Rust-side config (main.tsx already
      // applied it pre-paint; this keeps the store in agreement). Set
      // uiConfigLoaded once the real onboarding flag is in, whatever the
      // outcome, so the auto-open in App.tsx never acts on the default.
      try {
        const ui = await invoke<UiConfig>('get_ui_config');
        // Stage 3 migration of the legacy single remoteCatalogUrl: the
        // default hosted URL (or empty) is simply cleared; anything else
        // moves into the custom catalog field so existing setups keep
        // working. The legacy field ends up cleared in every case.
        const legacyUrl = ui.remoteCatalogUrl ?? '';
        let customUrl = ui.customCatalogUrl ?? '';
        let legacyNeedsClearing = false;
        if (legacyUrl) {
          if (legacyUrl !== DEFAULT_CATALOG_URL && !customUrl) {
            customUrl = legacyUrl;
          }
          legacyNeedsClearing = true;
        }
        set({
          theme: ui.theme,
          onboardingCompleted: ui.onboardingCompleted,
          showSystemComponents: ui.showSystemComponents ?? false,
          remoteCatalogUrl: legacyNeedsClearing ? '' : legacyUrl,
          customCatalogUrl: customUrl,
          defaultCatalogEnabled: ui.defaultCatalogEnabled ?? true,
          uiConfigLoaded: true,
        });
        if (legacyNeedsClearing) {
          void persistUiConfig(useInstallStore.getState());
        }
      } catch {
        set({ uiConfigLoaded: true });
        // Ignore outside Tauri webview
      }

      // Load each source's persisted cache independently. A broken cache is
      // logged and ignored — the built-in catalog always remains.
      await get().loadCachedCatalog('default');
      await get().loadCachedCatalog('custom');

      // Background refresh of the enabled remote sources, throttled to once
      // every few hours per source. Failures keep the cached/built-in
      // catalog (fetchCatalogSource logs them).
      const throttled = (source: 'default' | 'custom', lastRefreshed: number | null) =>
        Date.now() - (lastRefreshed ?? 0) < CATALOG_REFETCH_THROTTLE_MS;
      const schedule: Array<'default' | 'custom'> = [];
      if (
        get().defaultCatalogEnabled &&
        !throttled('default', get().defaultCatalogLastRefreshed)
      ) {
        schedule.push('default');
      }
      if (get().customCatalogUrl && !throttled('custom', get().customCatalogLastRefreshed)) {
        schedule.push('custom');
      }
      if (schedule.length > 0) {
        setTimeout(() => {
          for (const source of schedule) {
            void useInstallStore.getState().fetchCatalogSource(source, { silent: true });
          }
        }, 5000);
      }

      // Load update-management prefs (schedule, modes, overrides) before the
      // background scanner's launch check runs.
      await get().loadUpdatePrefs();

      // Load persisted AI config immediately on startup before slower WinGet scans
      await get().loadAiConfig();

      try {
        const status = await invoke<WingetStatus>('check_winget_status');
        set({ wingetStatus: status });
      } catch (err) {
        set({
          wingetStatus: {
            available: false,
            version: null,
            error: typeof err === 'string' ? err : 'WinGet unavailable',
          },
        });
      }

      await Promise.all([
        get().scanInstalledApps(),
        get().loadAuditData(),
      ]);

      // The safety audit (signature check + 60+ day unused scan) re-runs on
      // every app open, whatever the reminder schedule — only its
      // notification is threshold-gated (see useReminderScheduler).
      void get().runSafetyAudit();
    },

    loadAuditData: async () => {
      try {
        const [settings, cachedAudit] = await Promise.all([
          invoke<ReminderSettings>('get_reminder_settings'),
          invoke<SafetyAuditReport | null>('get_cached_safety_audit'),
        ]);
        set({ reminderSettings: settings, safetyAudit: cachedAudit });
      } catch {
        // Ignore when running outside Tauri webview
      }
    },

    saveReminderSettings: async (settings: ReminderSettings) => {
      set({ reminderSettings: settings });
      try {
        const saved = await invoke<ReminderSettings>('save_reminder_settings', { settings });
        set({ reminderSettings: saved });
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({ message: `Failed to save reminder settings: ${msg}`, type: 'error' });
      }
    },

    runSafetyAudit: async () => {
      set({ scanningAudit: true });
      try {
        const report = await invoke<SafetyAuditReport>('run_safety_audit');
        set({ safetyAudit: report });
        return report;
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({ message: `Safety audit failed: ${msg}`, type: 'error' });
        return null;
      } finally {
        set({ scanningAudit: false });
      }
    },

    scanInstalledApps: async () => {
      if (get().scanningInstalled) return;
      set({ scanningInstalled: true, scanError: null });
      try {
        const res = await invoke<InstalledScanResult>('scan_installed_apps');
        const map: Record<string, InstalledAppInfo> = {};
        const nextPhases: Record<string, InstallPhase> = { ...get().phases };
        // Catalog ids of matched items whose appId is the item id (Local PC /
        // name-only rows): Discover's Open/Installed state keys on the
        // catalog id, so those need a phase entry too.
        const catalogIds = new Set<string>();

        for (let item of res.apps) {
          // Stage 3a: generated apps are not in the embedded Rust catalog, so
          // the native scan can't match them. Annotate rows whose winget id
          // equals a merged-catalog wingetId so display (name/tagline/icon)
          // comes from the generated entry. matchedBy is left untouched —
          // these rows keep no catalog-driven upgrade actions.
          if (!item.catalogId && item.id) {
            const genMatch = get().mergedCatalog.find(
              app => app.wingetId?.toLowerCase() === item.id.toLowerCase()
            );
            if (genMatch) {
              item = { ...item, catalogId: genMatch.id };
            }
          }
          map[item.appId] = item;
          const cur = nextPhases[item.appId];
          if (!cur || cur === 'idle' || cur === 'error') {
            nextPhases[item.appId] = 'done';
          }
          if (item.catalogId) {
            catalogIds.add(item.catalogId);
            const catPhase = nextPhases[item.catalogId];
            if (!catPhase || catPhase === 'idle' || catPhase === 'error') {
              nextPhases[item.catalogId] = 'done';
            }
          }
        }

        const reconciledPhases = reconcileInstalledCatalogPhases(
          { installedApps: map, phases: nextPhases },
          get().mergedCatalog
        );
        const scannedNames = new Set(
          Object.values(map).map(item => normalizedAppName(item.name)).filter(Boolean)
        );
        const catalogNameCounts = new Map<string, number>();
        for (const app of get().mergedCatalog) {
          const key = normalizedAppName(app.name);
          if (key) catalogNameCounts.set(key, (catalogNameCounts.get(key) ?? 0) + 1);
        }
        for (const app of get().mergedCatalog) {
          const key = normalizedAppName(app.name);
          if (key && catalogNameCounts.get(key) === 1 && scannedNames.has(key)) {
            catalogIds.add(app.id);
          }
        }
        Object.assign(nextPhases, reconciledPhases);

        for (const [id, phase] of Object.entries(nextPhases)) {
          if (
            phase === 'done' &&
            !map[id] &&
            !catalogIds.has(id) &&
            !get().wingetMeta[id]
          ) {
            nextPhases[id] = 'idle';
          }
        }

        set({ installedApps: map, phases: nextPhases });

        if (res.warning) {
          // Winget failed but the registry succeeded: keep the list, warn.
          get().pushToast({ message: res.warning, type: 'error' });
        }
      } catch (err) {
        // Surface scan failures: an empty result must never look like
        // "no apps detected" when the scan itself failed. The toast makes
        // the failure visible outside the Installed tab too (e.g. Discover,
        // where a silent failure would just show "Get" for everything).
        const msg = typeof err === 'string' ? err : String(err);
        set({ scanError: msg });
        get().pushToast({
          message: `Installed-app scan failed: ${msg}`,
          type: 'error',
        });
      } finally {
        set({ scanningInstalled: false });
      }
    },

    checkUpdates: async (opts?: { force?: boolean; notify?: boolean }) => {
      const state = get();
      if (state.checkingUpdates) return false;

      // Staleness gate for automatic checks on tab mount: skip re-running the
      // (slow) winget upgrade scan when a fresh result already exists. Manual
      // "Check now" always forces a fresh scan.
      const fresh =
        state.lastUpdateCheckAt !== null &&
        Date.now() - state.lastUpdateCheckAt < 5 * 60 * 1000;
      if (!opts?.force && fresh && !state.updatesError) return false;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        set({ updatesError: OFFLINE_UPDATE_ERROR });
        get().pushToast({ message: OFFLINE_UPDATE_ERROR, type: 'error' });
        return false;
      }

      set({ checkingUpdates: true, updatesError: null });
      try {
        const list = await invoke<AppUpdateInfo[]>('check_updates');
        const map: Record<string, AppUpdateInfo> = {};
        for (const item of list) {
          map[item.appId] = item;
        }
        set({ updates: map, lastUpdateCheckAt: Date.now() });
        if (opts?.notify) {
          const prefs = get().updatePrefs;
          const newOnes = list.filter(
            item =>
              resolveUpdateMode(prefs, item.appId) === 'notify' &&
              prefs.notifiedUpdates[item.appId] !== item.availableVersion
          );
          if (newOnes.length > 0) {
            get().pushToast({
              message: `${newOnes.length} app update${newOnes.length === 1 ? '' : 's'} available.`,
              type: 'info',
            });
            let sent = false;
            if (beginUpdateNotification()) {
              try {
                let granted = await isPermissionGranted();
                if (!granted) granted = (await requestPermission()) === 'granted';
                if (granted) {
                  await sendNotification({
                    title: `GetX: ${newOnes.length} app update${newOnes.length === 1 ? '' : 's'} available`,
                    body: `${newOnes.map(item => item.name).slice(0, 3).join(', ')}${newOnes.length > 3 ? '…' : ''} — open Updates to install.`,
                  });
                  sent = true;
                }
              } catch {
                // Notification permission/platform failures do not affect scans.
              } finally {
                endUpdateNotification();
              }
            }
            if (sent) {
              const notified = { ...prefs.notifiedUpdates };
              for (const item of list) {
                if (resolveUpdateMode(prefs, item.appId) === 'notify') {
                  notified[item.appId] = item.availableVersion;
                }
              }
              await get().markUpdatesNotified(notified);
              await get().recordUpdateNotify();
            }
          }
        }
        return true;
      } catch (err) {
        const rawMessage = typeof err === 'string' ? err : String(err);
        const msg = isNetworkUnavailable(err) ? OFFLINE_UPDATE_ERROR : rawMessage;
        set({ updatesError: msg });
        get().pushToast({
          message: msg === OFFLINE_UPDATE_ERROR ? msg : `Update check failed: ${msg}`,
          type: 'error',
        });
        return false;
      } finally {
        set({ checkingUpdates: false });
      }
    },

    startInstall: (appId: string) => {
      enqueueJob({ appId, kind: 'install' });
    },

    startWingetInstall: (wingetId: string, name: string, source?: string | null) => {
      enqueueJob({ appId: wingetId, kind: 'winget_package', name, source });
    },

    enqueuePack: (appIds: string[]) => {
      const state = get();
      for (const appId of appIds) {
        const isInstalled =
          Boolean(state.installedApps[appId]) || state.phases[appId] === 'done';
        if (!isInstalled) {
          enqueueJob({ appId, kind: 'install' });
        }
      }
    },

    upgradeApp: (appId: string, wingetId?: string, name?: string) => {
      enqueueJob({ appId, kind: 'upgrade', wingetId, name });
    },

    updateAll: () => {
      const updateList = Object.values(get().updates);
      get().updateSelected(
        updateList.map(item => ({
          appId: item.appId,
          wingetId: item.id,
          name: item.name,
        }))
      );
    },

    updateSelected: (items: BatchItem[]) => {
      const state = get();
      if (items.length === 0) return;
      if (state.batchSummary?.running) {
        get().pushToast({ message: 'A batch is already running.', type: 'error' });
        return;
      }
      if (state.activeJob !== null || state.queue.length > 0) {
        get().pushToast({
          message: 'Wait for the current install/update to finish first.',
          type: 'error',
        });
        return;
      }

      const names: Record<string, string> = {};
      const pending: string[] = [];
      const skipped: BatchSummaryItem[] = [];

      for (const item of items) {
        const name =
          item.name ??
          catalogMap.get(item.appId)?.name ??
          state.installedApps[item.appId]?.name ??
          item.appId;
        names[item.appId] = name;
        const phase = state.phases[item.appId];
        if (
          phase === 'queued' ||
          phase === 'downloading' ||
          phase === 'verifying' ||
          phase === 'installing'
        ) {
          skipped.push({ appId: item.appId, name });
        } else {
          pending.push(item.appId);
        }
      }

      const summary: BatchSummary = {
        kind: 'update',
        auto: false,
        running: pending.length > 0,
        total: items.length,
        completed: skipped.length,
        pending,
        names,
        currentName: null,
        succeeded: [],
        failed: [],
        skipped,
      };
      set({ batchSummary: summary });

      for (const item of items) {
        if (!pending.includes(item.appId)) continue;
        enqueueJob({
          appId: item.appId,
          kind: 'upgrade',
          wingetId: item.wingetId,
          name: names[item.appId],
        });
      }
    },

    enqueueAutoUpdates: (items: BatchItem[], versions: Record<string, string>) => {
      const state = get();
      // Never auto-update while any install/update/uninstall work is active;
      // the scanner retries on its next tick once the queue is idle.
      if (items.length === 0 || !queueIdle()) return;
      if (state.batchSummary?.running) return;

      const names: Record<string, string> = {};
      const pending: string[] = [];
      const skipped: BatchSummaryItem[] = [];

      for (const item of items) {
        const name = item.name ?? catalogMap.get(item.appId)?.name ?? item.appId;
        names[item.appId] = name;
        const phase = state.phases[item.appId];
        if (
          phase === 'queued' ||
          phase === 'downloading' ||
          phase === 'verifying' ||
          phase === 'installing'
        ) {
          skipped.push({ appId: item.appId, name });
        } else {
          pending.push(item.appId);
        }
      }

      if (pending.length === 0) return;

      set({
        batchSummary: {
          kind: 'update',
          auto: true,
          running: true,
          total: items.length,
          completed: skipped.length,
          pending,
          names,
          currentName: null,
          succeeded: [],
          failed: [],
          skipped,
          autoVersions: versions,
        },
      });

      for (const item of items) {
        if (!pending.includes(item.appId)) continue;
        enqueueJob({
          appId: item.appId,
          kind: 'upgrade',
          wingetId: item.wingetId,
          name: names[item.appId],
        });
      }
    },

    uninstallSelected: async (items: BatchItem[]) => {
      const state = get();
      if (items.length === 0) return;
      if (state.batchSummary?.running) {
        get().pushToast({ message: 'A batch is already running.', type: 'error' });
        return;
      }
      // Block batch uninstalls while any install/update job is active (and
      // vice versa, via the guard in enqueueJob).
      if (state.activeJob !== null || state.queue.length > 0) {
        get().pushToast({
          message: 'Wait for the current install/update to finish first.',
          type: 'error',
        });
        return;
      }

      const names: Record<string, string> = {};
      const pending: string[] = [];
      for (const item of items) {
        const name =
          item.name ??
          catalogMap.get(item.appId)?.name ??
          state.installedApps[item.appId]?.name ??
          item.appId;
        names[item.appId] = name;
        pending.push(item.appId);
      }

      const initialSummary: BatchSummary = {
        kind: 'uninstall',
        auto: false,
        running: true,
        total: items.length,
        completed: 0,
        pending,
        names,
        currentName: names[pending[0]] ?? null,
        succeeded: [],
        failed: [],
        skipped: [],
      };
      set({ batchSummary: initialSummary });

      let summary = get().batchSummary ?? initialSummary;
      if (!get().batchSummary) {
        console.warn('Batch uninstall summary disappeared before processing started; continuing safely.');
      }
      for (const appId of pending) {
        const currentSummary = get().batchSummary;
        if (!currentSummary) {
          console.warn('Batch uninstall summary was cleared during the batch; continuing safely.');
        }
        summary = { ...(currentSummary ?? summary), currentName: names[appId] ?? null };
        set({ batchSummary: summary });

        try {
          const info = get().installedApps[appId];
          await invoke('uninstall_app', {
            appId,
            wingetId: info?.id ?? null,
            name: names[appId],
            source: info?.source ?? null,
          });
          set(s => {
            const nextInstalled = { ...s.installedApps };
            delete nextInstalled[appId];
            const nextUpdates = { ...s.updates };
            delete nextUpdates[appId];
            return {
              installedApps: nextInstalled,
              updates: nextUpdates,
              phases: { ...s.phases, [appId]: 'idle' as InstallPhase },
              progress: { ...s.progress, [appId]: 0 },
              messages: { ...s.messages, [appId]: '' },
            };
          });
          summary = applyBatchOutcome(get().batchSummary ?? summary, appId, 'succeeded');
        } catch (err) {
          const msg = typeof err === 'string' ? err : String(err);
          summary = applyBatchOutcome(get().batchSummary ?? summary, appId, 'failed', msg);
        }
        // A failure must not stop the remaining uninstalls.
        set({ batchSummary: summary });
      }

      if (!summary.running) {
        const parts = [`${summary.succeeded.length} uninstalled`];
        if (summary.failed.length > 0) parts.push(`${summary.failed.length} failed`);
        if (summary.skipped.length > 0) parts.push(`${summary.skipped.length} skipped`);
        get().pushToast({
          message: `Batch uninstall finished: ${parts.join(', ')}.`,
          type: summary.failed.length > 0 ? 'error' : 'info',
        });
      }

      // Drop per-app update overrides for successfully removed apps so the
      // config file does not collect stale entries.
      const succeededIds = summary.succeeded.map(i => i.appId);
      if (succeededIds.length > 0) {
        void get().removeAppUpdateModes(succeededIds);
      }
      void get().scanInstalledApps();
    },

    dismissBatchSummary: () => set({ batchSummary: null }),

    isQueueIdle: () => queueIdle(),

    loadUpdatePrefs: async () => {
      try {
        const prefs = await invoke<UpdatePrefs>('get_update_prefs');
        set({ updatePrefs: { ...DEFAULT_UPDATE_PREFS, ...prefs }, updatePrefsLoaded: true });
      } catch {
        // Outside Tauri webview: keep safe defaults (notify + onLaunch).
        set({ updatePrefsLoaded: true });
      }
    },

    setUpdateSchedule: async (schedule: UpdateSchedule) => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const next = { ...DEFAULT_UPDATE_PREFS, ...fresh, schedule };
        const saved = await invoke<UpdatePrefs>('save_update_prefs', { prefs: next });
        set({ updatePrefs: saved });
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({ message: `Failed to save update schedule: ${msg}`, type: 'error' });
      }
    },

    setGlobalUpdateMode: async (mode: UpdateMode) => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const next = { ...DEFAULT_UPDATE_PREFS, ...fresh, defaultMode: mode };
        const saved = await invoke<UpdatePrefs>('save_update_prefs', { prefs: next });
        set({ updatePrefs: saved });
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({ message: `Failed to save update mode: ${msg}`, type: 'error' });
      }
    },

    setAppUpdateMode: async (appId: string, mode: UpdateMode | null) => {
      try {
        // Read the latest file so a concurrent save is never clobbered.
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const perApp = { ...fresh.perApp };
        if (mode === null) {
          delete perApp[appId];
        } else {
          perApp[appId] = mode;
        }
        const next = { ...DEFAULT_UPDATE_PREFS, ...fresh, perApp };
        const saved = await invoke<UpdatePrefs>('save_update_prefs', { prefs: next });
        set({ updatePrefs: saved });
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({ message: `Failed to save update override: ${msg}`, type: 'error' });
      }
    },

    removeAppUpdateModes: async (appIds: string[]) => {
      if (appIds.length === 0) return;
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const perApp = { ...fresh.perApp };
        let changed = false;
        for (const appId of appIds) {
          if (perApp[appId] !== undefined) {
            delete perApp[appId];
            changed = true;
          }
        }
        if (!changed) return;
        const saved = await invoke<UpdatePrefs>('save_update_prefs', {
          prefs: { ...DEFAULT_UPDATE_PREFS, ...fresh, perApp },
        });
        set({ updatePrefs: saved });
      } catch {
        // Non-fatal: stale overrides are harmless.
      }
    },

    recordAutoUpdateFailure: async (appId: string, version: string) => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const attempts = { ...fresh.autoUpdateAttempts };
        const prev = attempts[appId];
        const count = prev && prev.version === version ? prev.attempts + 1 : 1;
        attempts[appId] = { version, attempts: count };
        const saved = await invoke<UpdatePrefs>('save_update_prefs', {
          prefs: { ...DEFAULT_UPDATE_PREFS, ...fresh, autoUpdateAttempts: attempts },
        });
        set({ updatePrefs: saved });
      } catch {
        // Non-fatal: worst case the scanner retries on a later scan.
      }
    },

    clearAutoUpdateFailure: async (appId: string) => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        if (fresh.autoUpdateAttempts[appId] === undefined) return;
        const attempts = { ...fresh.autoUpdateAttempts };
        delete attempts[appId];
        const saved = await invoke<UpdatePrefs>('save_update_prefs', {
          prefs: { ...DEFAULT_UPDATE_PREFS, ...fresh, autoUpdateAttempts: attempts },
        });
        set({ updatePrefs: saved });
      } catch {
        // Non-fatal.
      }
    },

    markUpdatesNotified: async (versions: Record<string, string>) => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const saved = await invoke<UpdatePrefs>('save_update_prefs', {
          prefs: { ...DEFAULT_UPDATE_PREFS, ...fresh, notifiedUpdates: versions },
        });
        set({ updatePrefs: saved });
      } catch {
        // Non-fatal: worst case a notification repeats once.
      }
    },

    recordAutoScan: async () => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const saved = await invoke<UpdatePrefs>('save_update_prefs', {
          prefs: { ...DEFAULT_UPDATE_PREFS, ...fresh, lastAutoScanAt: Date.now() },
        });
        set({ updatePrefs: saved });
      } catch {
        // Non-fatal.
      }
    },

    recordUpdateNotify: async () => {
      try {
        const fresh = await invoke<UpdatePrefs>('get_update_prefs');
        const saved = await invoke<UpdatePrefs>('save_update_prefs', {
          prefs: { ...DEFAULT_UPDATE_PREFS, ...fresh, lastNotifyAt: Date.now() },
        });
        set({ updatePrefs: saved });
      } catch {
        // Non-fatal: worst case the next scan notifies again.
      }
    },

    cancelInstall: async (appId: string) => {
      const state = get();
      if (state.phases[appId] === 'queued') {
        set(s => ({
          queue: s.queue.filter(j => j.appId !== appId),
          phases: { ...s.phases, [appId]: 'idle' },
          progress: { ...s.progress, [appId]: 0 },
          messages: { ...s.messages, [appId]: '' },
        }));
        noteBatchJobOutcome(appId, 'skipped');
        return;
      }

      if (state.activeJob?.appId === appId) {
        try {
          await invoke('cancel_install', { appId });
        } catch (err) {
          const msg = typeof err === 'string' ? err : String(err);
          get().pushToast({ message: `Cancel failed: ${msg}`, type: 'error' });
        }
      }
    },

    openApp: async (appId: string, wingetId?: string, name?: string) => {
      const now = Date.now();
      const lastOpenAt = lastOpenAttemptAt.get(appId) ?? 0;
      if (openingApps.has(appId) || now - lastOpenAt < OPEN_APP_DEBOUNCE_MS) return;
      openingApps.add(appId);
      lastOpenAttemptAt.set(appId, now);
      if (lastOpenAttemptAt.size > 256) {
        for (const [id, openedAt] of lastOpenAttemptAt) {
          if (now - openedAt >= OPEN_APP_DEBOUNCE_MS) lastOpenAttemptAt.delete(id);
        }
      }
      const catalogApp =
        catalogMap.get(appId) ??
        get().mergedCatalog.find(a => a.id === appId) ??
        get().wingetMeta[appId];
      try {
        await invoke('open_app', {
          appId,
          wingetId: wingetId ?? catalogApp?.wingetId ?? null,
          launchExe: catalogApp?.launchExe || null,
          name: name ?? catalogApp?.name ?? null,
        });
      } catch (err) {
        const appName = name ?? catalogApp?.name ?? appId;
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({
          message: `Could not open ${appName}: ${msg}`,
          type: 'error',
          appName,
        });
      } finally {
        openingApps.delete(appId);
      }
    },

    uninstallApp: async (appId: string, wingetId?: string, name?: string) => {
      const appName =
        name ??
        get().installedApps[appId]?.name ??
        catalogMap.get(appId)?.name ??
        appId;
      try {
        await invoke('uninstall_app', {
          appId,
          wingetId: wingetId ?? null,
          name: appName,
          source: get().installedApps[appId]?.source ?? null,
        });
        set(s => {
          const nextInstalled = { ...s.installedApps };
          delete nextInstalled[appId];
          const nextUpdates = { ...s.updates };
          delete nextUpdates[appId];
          return {
            installedApps: nextInstalled,
            updates: nextUpdates,
            phases: { ...s.phases, [appId]: 'idle' },
            progress: { ...s.progress, [appId]: 0 },
            messages: { ...s.messages, [appId]: '' },
          };
        });
        get().pushToast({ message: `Uninstalled ${appName}`, type: 'info' });
        // Drop the per-app update override so the config file does not
        // collect stale entries for removed apps.
        void get().removeAppUpdateModes([appId]);
        void get().scanInstalledApps();
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({
          message: `Uninstall failed for ${appName}: ${msg}`,
          type: 'error',
          appName,
        });
      }
    },

    resetInstall: (appId: string) => {
      set(s => ({
        phases: { ...s.phases, [appId]: 'idle' },
        progress: { ...s.progress, [appId]: 0 },
        messages: { ...s.messages, [appId]: '' },
      }));
    },
  };
});
