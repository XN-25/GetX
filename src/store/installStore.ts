import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { applyTheme } from '../hooks/useTheme';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import catalogData from '../data/catalog.json';
import type {
  AiAppAnalysis,
  AiConfig,
  AppCategory,
  AppUpdateInfo,
  CatalogApp,
  InstallPhase,
  InstallProgressPayload,
  InstalledAppInfo,
  ReminderSettings,
  SafetyAuditReport,
  ThemePreference,
  UiConfig,
  WingetSearchResult,
  WingetStatus,
} from '../types/catalog';
import type { ShareAppRef, SharedPackPayload } from '../utils/shareCodec';

const catalogMap = new Map<string, CatalogApp>(
  (catalogData as CatalogApp[]).map(app => [app.id, app])
);

export type NavSection = 'dashboard' | 'discover' | 'packs' | 'updates' | 'installed' | 'settings';

export interface ToastItem {
  id: string;
  message: string;
  type: 'error' | 'info';
  appId?: string;
  appName?: string;
  wingetName?: string;
  retryKind?: 'install' | 'upgrade' | 'winget_package';
}

export interface QueueJob {
  appId: string;
  kind: 'install' | 'upgrade' | 'winget_package';
  name?: string;
  wingetId?: string;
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
  initialized: boolean;
  /// True once get_ui_config has resolved in initialize(); the onboarding
  /// auto-open must wait for this so a not-yet-loaded flag (default false)
  /// does not pop the guide on every launch.
  uiConfigLoaded: boolean;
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
  completeOnboarding: () => Promise<void>;
  resetOnboarding: () => Promise<void>;
  setOnboardingOpen: (open: boolean) => void;
  dismissWingetBanner: () => void;
  dismissToast: (id: string) => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;

  scanInstalledApps: () => Promise<void>;
  checkUpdates: (opts?: { force?: boolean }) => Promise<void>;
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
  startWingetInstall: (wingetId: string, name: string, pkg?: WingetSearchResult) => void;
  enqueuePack: (appIds: string[]) => void;
  upgradeApp: (appId: string, wingetId?: string, name?: string) => void;
  updateAll: () => void;
  cancelInstall: (appId: string) => Promise<void>;
  openApp: (appId: string, wingetId?: string, name?: string) => Promise<void>;
  uninstallApp: (appId: string, wingetId?: string, name?: string) => Promise<void>;
  resetInstall: (appId: string) => void;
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

    const cmd =
      nextJob.kind === 'upgrade'
        ? 'upgrade_app'
        : nextJob.kind === 'winget_package'
          ? 'install_winget_package'
          : 'install_app';

    const args =
      nextJob.kind === 'winget_package'
        ? { wingetId: nextJob.appId, name: nextJob.name ?? nextJob.appId }
        : nextJob.kind === 'upgrade'
          ? {
              appId: nextJob.appId,
              wingetId: nextJob.wingetId ?? null,
              name: nextJob.name ?? null,
            }
          : { appId: nextJob.appId };

    try {
      await invoke(cmd, args);
      const catalogApp = catalogMap.get(nextJob.appId) ?? get().wingetMeta[nextJob.appId];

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
    } catch (err) {
      const errMsg = typeof err === 'string' ? err : String(err);
      const wasUserCancelled =
        errMsg === 'Installation cancelled' && get().phases[nextJob.appId] !== 'error';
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

      if (!wasUserCancelled && !alreadyErroredViaEvent) {
        const appName =
          nextJob.name ??
          catalogMap.get(nextJob.appId)?.name ??
          get().wingetMeta[nextJob.appId]?.name ??
          nextJob.appId;
        get().pushToast({
          message: errMsg,
          type: 'error',
          appId: nextJob.appId,
          appName,
          wingetName: nextJob.kind === 'winget_package' ? appName : undefined,
          retryKind: nextJob.kind,
        });
      }
    } finally {
      void runNextInQueue();
    }
  }

  function enqueueJob(job: QueueJob) {
    const state = get();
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
    initialized: false,
    uiConfigLoaded: false,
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
      try {
        await invoke<UiConfig>('save_ui_config', {
          config: { theme, onboardingCompleted: get().onboardingCompleted },
        });
      } catch {
        // Ignore outside Tauri webview
      }
    },

    completeOnboarding: async () => {
      set({ onboardingCompleted: true, onboardingOpen: false });
      try {
        await invoke<UiConfig>('save_ui_config', {
          config: { theme: get().theme, onboardingCompleted: true },
        });
      } catch {
        // Ignore outside Tauri webview
      }
    },

    setOnboardingOpen: (open: boolean) => set({ onboardingOpen: open }),

    // Testing helper: clears onboarding_completed so the guide shows again on
    // the next launch. Persists via save_ui_config like completeOnboarding.
    resetOnboarding: async () => {
      set({ onboardingCompleted: false });
      try {
        await invoke<UiConfig>('save_ui_config', {
          config: { theme: get().theme, onboardingCompleted: false },
        });
      } catch {
        // Ignore outside Tauri webview
      }
    },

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
        set({ theme: ui.theme, onboardingCompleted: ui.onboardingCompleted, uiConfigLoaded: true });
      } catch {
        set({ uiConfigLoaded: true });
        // Ignore outside Tauri webview
      }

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
      set({ scanningInstalled: true, scanError: null });
      try {
        const list = await invoke<InstalledAppInfo[]>('scan_installed_apps');
        const map: Record<string, InstalledAppInfo> = {};
        const nextPhases: Record<string, InstallPhase> = { ...get().phases };

        for (const item of list) {
          map[item.appId] = item;
          const cur = nextPhases[item.appId];
          if (!cur || cur === 'idle' || cur === 'error') {
            nextPhases[item.appId] = 'done';
          }
        }

        for (const [id, phase] of Object.entries(nextPhases)) {
          if (phase === 'done' && !map[id] && !get().wingetMeta[id]) {
            nextPhases[id] = 'idle';
          }
        }

        set({ installedApps: map, phases: nextPhases });
      } catch (err) {
        // Surface scan failures: an empty result must never look like
        // "no apps detected" when the scan itself failed.
        const msg = typeof err === 'string' ? err : String(err);
        set({ scanError: msg });
      } finally {
        set({ scanningInstalled: false });
      }
    },

    checkUpdates: async (opts?: { force?: boolean }) => {
      const state = get();
      if (state.checkingUpdates) return;

      // Staleness gate for automatic checks on tab mount: skip re-running the
      // (slow) winget upgrade scan when a fresh result already exists. Manual
      // "Check now" always forces a fresh scan.
      const fresh =
        state.lastUpdateCheckAt !== null &&
        Date.now() - state.lastUpdateCheckAt < 5 * 60 * 1000;
      if (!opts?.force && fresh && !state.updatesError) return;

      set({ checkingUpdates: true, updatesError: null });
      try {
        const list = await invoke<AppUpdateInfo[]>('check_updates');
        const map: Record<string, AppUpdateInfo> = {};
        for (const item of list) {
          map[item.appId] = item;
        }
        set({ updates: map, lastUpdateCheckAt: Date.now() });
      } catch (err) {
        const msg = typeof err === 'string' ? err : String(err);
        set({ updatesError: msg });
        get().pushToast({ message: `Update check failed: ${msg}`, type: 'error' });
      } finally {
        set({ checkingUpdates: false });
      }
    },

    startInstall: (appId: string) => {
      enqueueJob({ appId, kind: 'install' });
    },

    startWingetInstall: (wingetId: string, name: string, pkg?: WingetSearchResult) => {
      if (pkg) {
        const item = buildCatalogItemFromWinget(pkg);
        set(s => ({ wingetMeta: { ...s.wingetMeta, [wingetId]: item } }));
      }
      enqueueJob({ appId: wingetId, kind: 'winget_package', name });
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
      for (const item of updateList) {
        enqueueJob({
          appId: item.appId,
          kind: 'upgrade',
          wingetId: item.id,
          name: item.name,
        });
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
      try {
        await invoke('open_app', {
          appId,
          wingetId: wingetId ?? null,
          launchExe: null,
          name: name ?? null,
        });
      } catch (err) {
        const appName = name ?? catalogMap.get(appId)?.name ?? appId;
        const msg = typeof err === 'string' ? err : String(err);
        get().pushToast({
          message: `Could not open ${appName}: ${msg}`,
          type: 'error',
          appName,
        });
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
