import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  ChevronDown,
  Clock,
  Cpu,
  HardDrive,
  KeyRound,
  Laptop,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import catalogData from '../data/catalog.json';
import { sendTestNotification } from '../hooks/useReminderScheduler';
import { useInstallStore } from '../store/installStore';
import type {
  CatalogApp,
  ReminderSettings,
  SafetyReminderFrequency,
  UpdateReminderFrequency,
} from '../types/catalog';
import AppIcon from '../components/AppIcon';

const catalog = catalogData as CatalogApp[];
const catalogById = new Map(catalog.map(app => [app.id, app]));

type AuditFilter = 'all' | 'unsigned' | 'unused';

const DEFAULT_SETTINGS: ReminderSettings = {
  updateReminder: 'daily',
  safetyReminder: 'weekly',
  minimizeToTray: true,
  lastUpdateNotifiedAt: null,
  lastSafetyNotifiedAt: null,
};

function formatSize(mb: number): string {
  if (mb <= 0) return '—';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb.toFixed(0)} MB`;
}

function catalogIconProps(
  appId: string,
  appName: string,
  wingetId: string | null | undefined,
  size: number
) {
  const catApp = catalogById.get(appId);
  const initial =
    catApp?.iconInitial ??
    (appName
      .split(/\s+/)
      .slice(0, 2)
      .map(w => w[0]?.toUpperCase() ?? '')
      .join('') ||
      'AP');
  return {
    appId,
    appName,
    simpleIconSlug: catApp?.simpleIconSlug ?? null,
    accentColor: catApp?.accentColor ?? 'rgb(var(--icon-fallback))',
    initial,
    wingetId: wingetId ?? catApp?.wingetId,
    launchExe: catApp?.launchExe,
    homepage: catApp?.homepage,
    size,
  };
}

export default function DashboardView() {
  const installedApps = useInstallStore(s => s.installedApps);
  const updates = useInstallStore(s => s.updates);
  const safetyAudit = useInstallStore(s => s.safetyAudit);
  const scanningAudit = useInstallStore(s => s.scanningAudit);
  const reminderSettings = useInstallStore(s => s.reminderSettings) ?? DEFAULT_SETTINGS;
  const saveReminderSettings = useInstallStore(s => s.saveReminderSettings);
  const runSafetyAudit = useInstallStore(s => s.runSafetyAudit);
  const uninstallApp = useInstallStore(s => s.uninstallApp);
  const pushToast = useInstallStore(s => s.pushToast);
  const setPcCloneOpen = useInstallStore(s => s.setPcCloneOpen);
  const setAiSettingsOpen = useInstallStore(s => s.setAiSettingsOpen);
  const checkUpdates = useInstallStore(s => s.checkUpdates);

  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');
  const [signedOpen, setSignedOpen] = useState(false);
  const [showAllAttention, setShowAllAttention] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Refresh pending updates when the Dashboard opens, not only from the Updates tab
  useEffect(() => {
    void checkUpdates();
  }, [checkUpdates]);

  const installedCount = Object.keys(installedApps).length;
  const updateCount = Object.keys(updates).length;
  const signedCount = safetyAudit?.signedCount ?? 0;
  const unsignedCount = safetyAudit?.unsignedCount ?? 0;
  const unused60dCount = safetyAudit?.unused60dCount ?? 0;

  const pendingUpdateList = useMemo(
    () => Object.values(updates).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    [updates]
  );

  const unusedApps = useMemo(() => {
    const apps = safetyAudit?.apps ?? [];
    return apps
      .filter(app => app.isUnused60d)
      .sort((a, b) => (b.daysSinceLastUse ?? -1) - (a.daysSinceLastUse ?? -1));
  }, [safetyAudit]);

  const unsignedAppsList = useMemo(
    () => (safetyAudit?.apps ?? []).filter(app => app.signatureStatus === 'NotSigned'),
    [safetyAudit]
  );

  const unknownAppsList = useMemo(
    () =>
      (safetyAudit?.apps ?? []).filter(
        app => app.signatureStatus !== 'Valid' && app.signatureStatus !== 'NotSigned'
      ),
    [safetyAudit]
  );

  const signedAppsList = useMemo(
    () => (safetyAudit?.apps ?? []).filter(app => app.signatureStatus === 'Valid'),
    [safetyAudit]
  );

  const attentionApps = useMemo(() => {
    if (auditFilter === 'unsigned') return unsignedAppsList;
    if (auditFilter === 'unused')
      return (safetyAudit?.apps ?? []).filter(app => app.isUnused60d);
    return [...unsignedAppsList, ...unknownAppsList];
  }, [auditFilter, unsignedAppsList, unknownAppsList, safetyAudit]);

  const topResourceApps = useMemo(() => {
    const apps = safetyAudit?.apps ?? [];
    return [...apps]
      .filter(a => a.memoryMb > 0 || a.cpuSeconds > 0)
      .sort((a, b) => b.memoryMb - a.memoryMb || b.cpuSeconds - a.cpuSeconds)
      .slice(0, 8);
  }, [safetyAudit]);

  const maxMemory = useMemo(
    () => Math.max(100, ...topResourceApps.map(a => a.memoryMb)),
    [topResourceApps]
  );

  async function handleTestNotification() {
    const sent = await sendTestNotification();
    if (sent) {
      pushToast({ message: 'Test notification sent to Windows Action Center', type: 'info' });
    } else {
      pushToast({
        message: 'Notification permission was not granted by Windows',
        type: 'error',
      });
    }
  }

  async function handleUninstall(appId: string, wingetId: string | null, name: string) {
    setBusyId(appId);
    setConfirmId(null);
    await uninstallApp(appId, wingetId ?? undefined, name);
    await runSafetyAudit();
    setBusyId(null);
  }

  return (
    <div
      className="scroll-container flex flex-col h-full overflow-y-auto px-8 pt-7 pb-10"
      style={{
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--scrollbar-color) transparent',
      }}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
            Dashboard
          </h1>
          <p className="text-muted text-sm">
            Security hygiene, unused-app audit, and background reminder controls.
          </p>
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            onClick={() => setAiSettingsOpen(true)}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink transition duration-150
            "
          >
            <KeyRound size={12} strokeWidth={2} />
            AI Key
          </button>

          <button
            onClick={() => setPcCloneOpen(true)}
            disabled={installedCount === 0}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink disabled:opacity-40 transition duration-150
            "
          >
            <Laptop size={12} strokeWidth={2} />
            Clone PC Apps
          </button>

          <button
            onClick={() => void handleTestNotification()}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1]
              hover:bg-overlay/[0.12] hover:text-ink transition duration-150
            "
          >
            <Bell size={12} strokeWidth={2} />
            Test Notification
          </button>

          <button
            onClick={() => void runSafetyAudit()}
            disabled={scanningAudit}
            className="
              inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold
              bg-accent text-ink hover:bg-blue-500 active:scale-95 disabled:opacity-50
              transition duration-150
            "
          >
            <RefreshCw
              size={12}
              strokeWidth={2}
              className={scanningAudit ? 'animate-spin-cw' : ''}
            />
            {scanningAudit ? 'Scanning…' : 'Run Safety Scan'}
          </button>
        </div>
      </div>

      {/* 1. Top KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <div className="rounded-2xl p-4 bg-surface border border-overlay/[0.08]">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span>Installed Apps</span>
            <Activity size={14} className="text-ink/35" />
          </div>
          <div className="text-2xl font-bold text-ink font-mono">{installedCount}</div>
          <p className="text-[11px] text-ink/40 mt-1">Desktop WinGet & Portable</p>
        </div>

        <div className="rounded-2xl p-4 bg-surface border border-overlay/[0.08]">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span>Pending Updates</span>
            <RefreshCw size={14} className={updateCount > 0 ? 'text-accent' : 'text-ink/35'} />
          </div>
          <div className={`text-2xl font-bold font-mono ${updateCount > 0 ? 'text-accent' : 'text-ink'}`}>
            {updateCount}
          </div>
          <p className="text-[11px] text-ink/40 mt-1">
            {updateCount > 0 ? 'Updates ready in Updates tab' : 'All packages current'}
          </p>
        </div>

        <div className="rounded-2xl p-4 bg-surface border border-overlay/[0.08]">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span>Signature Health</span>
            {unsignedCount > 0 ? (
              <ShieldAlert size={14} className="text-warning" />
            ) : (
              <ShieldCheck size={14} className="text-success" />
            )}
          </div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-2xl font-bold text-success">{signedCount}</span>
            <span className="text-xs text-ink/35">/</span>
            <span className={`text-lg font-bold ${unsignedCount > 0 ? 'text-warning' : 'text-ink/50'}`}>
              {unsignedCount} unsigned
            </span>
          </div>
          <p className="text-[11px] text-ink/40 mt-1">
            {safetyAudit ? 'Authenticode verified' : 'Run scan to verify'}
          </p>
        </div>

        <div className="rounded-2xl p-4 bg-surface border border-overlay/[0.08]">
          <div className="flex items-center justify-between text-xs text-muted mb-2">
            <span>Unused Apps (60d+)</span>
            <Clock size={14} className={unused60dCount > 0 ? 'text-warning' : 'text-ink/35'} />
          </div>
          <div className={`text-2xl font-bold font-mono ${unused60dCount > 0 ? 'text-warning' : 'text-ink'}`}>
            {unused60dCount}
          </div>
          <p className="text-[11px] text-ink/40 mt-1">Candidates for cleanup</p>
        </div>
      </div>

      {/* 2. App Resource & Battery Impact Section */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Cpu size={15} className="text-ink/60" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">
              App Resource &amp; Battery Impact
            </h2>
          </div>

          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-overlay/[0.05] text-ink/55 border border-overlay/[0.08]">
            <Zap size={11} className={safetyAudit?.hasBattery ? 'text-warning' : 'text-ink/40'} />
            {safetyAudit?.hasBattery ? 'Battery Telemetry Active' : 'Desktop AC Mode'}
          </span>
        </div>

        {topResourceApps.length === 0 ? (
          <p className="text-xs text-ink/45 py-4 text-center">
            {safetyAudit
              ? 'No active background processes detected among audited apps.'
              : 'Run a Safety Scan to inspect active memory and CPU consumers.'}
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {topResourceApps.map(app => {
              const widthPct = Math.min(100, Math.max(6, (app.memoryMb / maxMemory) * 100));
              return (
                <div
                  key={`res-${app.appId}`}
                  className="p-3 rounded-xl bg-inset border border-overlay/[0.06]"
                >
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-semibold text-ink truncate">{app.name}</span>
                    <div className="flex items-center gap-3 font-mono text-[11px] text-ink/55 flex-shrink-0">
                      <span>{app.memoryMb.toFixed(0)} MB RAM</span>
                      <span>{app.cpuSeconds.toFixed(1)}s CPU</span>
                      {app.energyImpact && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold ${
                            app.energyImpact === 'High'
                              ? 'bg-warning/15 text-warning'
                              : app.energyImpact === 'Moderate'
                                ? 'bg-accent/15 text-accent'
                                : 'bg-overlay/[0.06] text-ink/60'
                          }`}
                        >
                          {app.energyImpact}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-overlay/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-accent/80 transition duration-300"
                      style={{ width: `${widthPct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Pending Updates */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <RefreshCw size={15} className="text-ink/60" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">Pending Updates</h2>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-overlay/[0.05] text-ink/55 border border-overlay/[0.08]">
            {updateCount} pending
          </span>
        </div>

        {pendingUpdateList.length === 0 ? (
          <p className="text-xs text-ink/45 py-4 text-center">
            All packages are current. Run a check from the Updates tab.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {pendingUpdateList.map(info => {
              return (
                <div
                  key={info.appId}
                  className="cv-row flex items-center gap-3.5 p-3 rounded-xl bg-inset border border-overlay/[0.06]"
                >
                  <AppIcon {...catalogIconProps(info.appId, info.name, info.id, 36)} />

                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-ink truncate">{info.name}</div>
                    <div className="text-[11px] text-ink/45 mt-0.5 font-mono truncate">
                      v{info.installedVersion} <span className="text-ink/30">→</span> v{info.availableVersion}
                    </div>
                  </div>

                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-overlay/[0.06] text-ink/50 border border-overlay/[0.06] flex-shrink-0 font-mono">
                    {info.id}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Security & Signing — summary + always-visible unsigned/unknown list */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center gap-2 mb-2">
          <ShieldCheck size={15} className="text-ink/60" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Security &amp; Signing</h2>
        </div>

        {!safetyAudit ? (
          <div className="py-8 text-center">
            <p className="text-xs text-ink/45 mb-3">
              No safety audit has been run yet.
            </p>
            <button
              onClick={() => void runSafetyAudit()}
              disabled={scanningAudit}
              className="h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.08] text-ink hover:bg-overlay/[0.14] transition-colors"
            >
              {scanningAudit ? 'Scanning…' : 'Run First Scan'}
            </button>
          </div>
        ) : (
          <>
            <p className="text-xs text-ink/45 mb-4">
              <span className="text-success font-semibold">{signedCount} signed</span>
              {', '}
              <span
                className={`font-semibold ${unsignedCount > 0 ? 'text-warning' : 'text-ink/60'}`}
              >
                {unsignedCount} unsigned
              </span>
              {', '}
              <span className="font-semibold text-ink/60">{unknownAppsList.length} unknown</span>
            </p>

            {/* All / Unsigned / Unused 60d filter tabs */}
            <div className="flex items-center gap-1.5 mb-3">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'unsigned', label: `Unsigned (${unsignedCount})` },
                  { id: 'unused', label: `Unused 60d+ (${unused60dCount})` },
                ] as const
              ).map(tab => (
                <button
                  key={tab.id}
                  onClick={() => {
                    setAuditFilter(tab.id);
                    setShowAllAttention(false);
                  }}
                  className={`h-7 px-3 rounded-full text-xs font-medium transition ${
                    auditFilter === tab.id
                      ? 'bg-ink text-canvas font-semibold'
                      : 'bg-overlay/[0.05] text-ink/55 hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Always visible — never collapsed */}
            {attentionApps.length === 0 ? (
              <p className="text-xs text-ink/45 py-4 text-center">
                {auditFilter === 'unused'
                  ? 'No apps have been idle for 60+ days.'
                  : 'No unsigned or unknown-signature apps detected.'}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {(showAllAttention ? attentionApps : attentionApps.slice(0, 5)).map(entry => {
                  const isConfirming = confirmId === entry.appId;
                  const isBusy = busyId === entry.appId;
                  const publisher =
                    catalogById.get(entry.appId)?.publisher ?? entry.wingetId ?? '—';

                  return (
                    <div
                      key={entry.appId}
                      className="cv-row flex items-center gap-3.5 p-3 rounded-xl bg-inset border border-overlay/[0.06]"
                    >
                      <AppIcon {...catalogIconProps(entry.appId, entry.name, entry.wingetId, 36)} />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-ink truncate">
                            {entry.name}
                          </span>
                          {entry.signatureStatus === 'NotSigned' ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-warning/15 text-warning border border-warning/25 flex-shrink-0">
                              Unsigned
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-overlay/[0.06] text-ink/45 flex-shrink-0">
                              Unknown
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 mt-0.5 text-[11px] text-ink/45">
                          <span className="truncate">{publisher}</span>
                          <span className="inline-flex items-center gap-1 font-mono flex-shrink-0">
                            <HardDrive size={11} className="text-ink/30" />
                            {formatSize(entry.sizeMb)}
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono flex-shrink-0">
                            <Clock size={11} className="text-ink/30" />
                            {entry.daysSinceLastUse !== null
                              ? entry.daysSinceLastUse === 0
                                ? 'Active today'
                                : `${entry.daysSinceLastUse}d ago`
                              : 'Access unknown'}
                          </span>
                        </div>
                      </div>

                      {isConfirming ? (
                        <div className="flex items-center gap-1.5 flex-shrink-0">
                          <button
                            onClick={() =>
                              void handleUninstall(entry.appId, entry.wingetId, entry.name)
                            }
                            className="h-7 px-3 rounded-full text-xs font-semibold bg-dangerAccent/20 text-dangerAccent border border-dangerAccent/30"
                          >
                            Confirm
                          </button>
                          <button
                            onClick={() => setConfirmId(null)}
                            className="h-7 px-2 text-xs text-ink/45 hover:text-ink"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => setConfirmId(entry.appId)}
                          disabled={isBusy}
                          className="
                            h-7 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5
                            text-ink/45 hover:text-dangerAccent hover:bg-dangerAccent/10
                            border border-transparent hover:border-dangerAccent/20
                            disabled:opacity-50 transition flex-shrink-0
                          "
                        >
                          <Trash2 size={12} />
                          {isBusy ? 'Removing…' : 'Uninstall'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {attentionApps.length > 5 && (
              <div className="flex justify-center mt-3">
                <button
                  onClick={() => setShowAllAttention(show => !show)}
                  className="h-7 px-3.5 rounded-full text-xs font-medium bg-overlay/[0.06] text-ink/70 border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
                >
                  {showAllAttention ? 'Show less' : `Show all ${attentionApps.length}`}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* 4b. Signed apps — the only collapsed section */}
      <div className="rounded-2xl bg-surface border border-overlay/[0.08] mb-5 overflow-hidden">
        <button
          onClick={() => setSignedOpen(open => !open)}
          aria-expanded={signedOpen}
          className="w-full flex items-center justify-between gap-3 p-5 text-left hover:bg-overlay/[0.02] transition-colors"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck size={15} className="text-success/70" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">
              Signed apps ({signedAppsList.length})
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-ink/40">{signedOpen ? 'Hide' : 'Show'}</span>
            <ChevronDown
              size={16}
              className={`text-ink/40 transition-transform duration-200 flex-shrink-0 ${
                signedOpen ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {signedOpen && (
          <div className="px-5 pb-5">
            {signedAppsList.length === 0 ? (
              <p className="text-xs text-ink/45 py-4 text-center">
                No validly signed apps in this audit.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {signedAppsList.map(entry => {
                  const publisher =
                    catalogById.get(entry.appId)?.publisher ?? entry.wingetId ?? '—';

                  return (
                    <div
                      key={`signed-${entry.appId}`}
                      className="cv-row flex items-center gap-3.5 p-3 rounded-xl bg-inset border border-overlay/[0.06]"
                    >
                      <AppIcon {...catalogIconProps(entry.appId, entry.name, entry.wingetId, 36)} />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-ink truncate">
                            {entry.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-success/15 text-success border border-success/25 flex-shrink-0">
                            Verified{entry.signer ? ` · ${entry.signer}` : ''}
                          </span>
                        </div>
                        <div className="text-[11px] text-ink/45 mt-0.5 truncate">{publisher}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 5. Unused Apps (60d+) */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-2">
            <Clock size={15} className="text-ink/60" strokeWidth={1.75} />
            <h2 className="text-sm font-semibold text-ink">Unused Apps (60d+)</h2>
          </div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium bg-overlay/[0.05] text-ink/55 border border-overlay/[0.08]">
            {unused60dCount} candidates
          </span>
        </div>

        {!safetyAudit ? (
          <p className="text-xs text-ink/45 py-4 text-center">
            Run a Safety Scan to detect apps unused for 60+ days.
          </p>
        ) : unusedApps.length === 0 ? (
          <p className="text-xs text-ink/45 py-4 text-center">
            No apps have been idle for 60+ days.
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {unusedApps.map(app => {
              return (
                <div
                  key={`unused-${app.appId}`}
                  className="cv-row flex items-center gap-3.5 p-3 rounded-xl bg-inset border border-overlay/[0.06]"
                >
                  <AppIcon {...catalogIconProps(app.appId, app.name, app.wingetId, 36)} />

                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-ink truncate">{app.name}</div>
                    <div className="text-[11px] text-ink/45 mt-0.5">
                      {app.daysSinceLastUse !== null
                        ? `Last used ${app.daysSinceLastUse === 0 ? 'today' : `${app.daysSinceLastUse}d ago`}`
                        : 'Last access unknown'}
                    </div>
                  </div>

                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ink/45 flex-shrink-0">
                    <HardDrive size={11} className="text-ink/30" />
                    {formatSize(app.sizeMb)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 6. Notification Reminders Card */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08]">
        <div className="flex items-center gap-2 mb-4">
          <Bell size={15} className="text-ink/60" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Notification Reminders</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Update Reminders */}
          <div className="p-3.5 rounded-xl bg-inset border border-overlay/[0.06]">
            <div className="text-xs font-medium text-ink mb-1">Update Reminders</div>
            <p className="text-[11px] text-ink/40 mb-3">
              Notify when desktop updates are available
            </p>
            <div className="flex items-center gap-1.5">
              {(['daily', 'weekly', 'off'] as UpdateReminderFrequency[]).map(freq => (
                <button
                  key={freq}
                  onClick={() =>
                    void saveReminderSettings({ ...reminderSettings, updateReminder: freq })
                  }
                  className={`h-7 px-3 rounded-full text-xs font-medium capitalize transition ${
                    reminderSettings.updateReminder === freq
                      ? 'bg-ink text-canvas font-semibold'
                      : 'bg-overlay/[0.05] text-ink/55 hover:text-ink'
                  }`}
                >
                  {freq}
                </button>
              ))}
            </div>
          </div>

          {/* Safety & Cleanup Reminders */}
          <div className="p-3.5 rounded-xl bg-inset border border-overlay/[0.06]">
            <div className="text-xs font-medium text-ink mb-1">
              Safety &amp; Cleanup Reminders
            </div>
            <p className="text-[11px] text-ink/40 mb-3">
              Audit unsigned &amp; 60d+ unused apps
            </p>
            <div className="flex items-center gap-1.5">
              {(['weekly', 'monthly', 'off'] as SafetyReminderFrequency[]).map(freq => (
                <button
                  key={freq}
                  onClick={() =>
                    void saveReminderSettings({ ...reminderSettings, safetyReminder: freq })
                  }
                  className={`h-7 px-3 rounded-full text-xs font-medium capitalize transition ${
                    reminderSettings.safetyReminder === freq
                      ? 'bg-ink text-canvas font-semibold'
                      : 'bg-overlay/[0.05] text-ink/55 hover:text-ink'
                  }`}
                >
                  {freq}
                </button>
              ))}
            </div>
          </div>

          {/* Minimize to Tray Toggle */}
          <div className="p-3.5 rounded-xl bg-inset border border-overlay/[0.06] flex flex-col justify-between">
            <div>
              <div className="text-xs font-medium text-ink mb-1">
                Minimize to Tray on Close
              </div>
              <p className="text-[11px] text-ink/40">
                Keep GetX running quietly in the system tray for reminders
              </p>
            </div>
            <button
              onClick={() =>
                void saveReminderSettings({
                  ...reminderSettings,
                  minimizeToTray: !reminderSettings.minimizeToTray,
                })
              }
              className={`mt-3 self-start h-7 px-3.5 rounded-full text-xs font-semibold transition ${
                reminderSettings.minimizeToTray
                  ? 'bg-success/15 text-success border border-success/30'
                  : 'bg-overlay/[0.06] text-ink/55 border border-overlay/[0.08]'
              }`}
            >
              {reminderSettings.minimizeToTray ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
