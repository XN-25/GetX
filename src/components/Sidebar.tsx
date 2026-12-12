import { Activity, Compass, Download, KeyRound, Layers, LayoutGrid, RefreshCw, Settings } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import packageJson from '../../package.json';
import { useInstallStore } from '../store/installStore';
import { useSelfUpdateStore } from '../store/selfUpdateStore';

type NavItem = {
  id: string;
  label: string;
  icon: React.ReactNode;
};

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: <Activity size={16} strokeWidth={1.75} />,
  },
  {
    id: 'discover',
    label: 'Discover',
    icon: <Compass size={16} strokeWidth={1.75} />,
  },
  {
    id: 'packs',
    label: 'Starter Packs',
    icon: <Layers size={16} strokeWidth={1.75} />,
  },
  {
    id: 'updates',
    label: 'Updates',
    icon: <RefreshCw size={16} strokeWidth={1.75} />,
  },
  {
    id: 'installed',
    label: 'Installed',
    icon: <LayoutGrid size={16} strokeWidth={1.75} />,
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: <Settings size={16} strokeWidth={1.75} />,
  },
];

interface SidebarProps {
  active: string;
  onNavigate: (id: string) => void;
}

export default function Sidebar({ active, onNavigate }: SidebarProps) {
  const [appVersion, setAppVersion] = useState(packageJson.version);
  const updateCount = useInstallStore(s => Object.keys(s.updates).length);
  const installedCount = useInstallStore(s => Object.keys(s.installedApps).length);
  const unsignedCount = useInstallStore(s => s.safetyAudit?.unsignedCount ?? 0);
  const dashboardAlertCount = updateCount + unsignedCount;
  const resetDiscover = useInstallStore(s => s.resetDiscover);
  const setAiSettingsOpen = useInstallStore(s => s.setAiSettingsOpen);
  // Stage 4: surface a pending GetX self-update right in the sidebar.
  const selfUpdateStatus = useSelfUpdateStore(s => s.status);
  const selfUpdateVersion = useSelfUpdateStore(s => s.version);
  const selfUpdateActive =
    selfUpdateStatus === 'available' || selfUpdateStatus === 'downloading' || selfUpdateStatus === 'ready';
  const aiConfigError = useInstallStore(s => s.aiConfigError);
  const aiConfigured = useInstallStore(
    s => Boolean(s.aiConfig && (s.aiConfig.provider === 'ollama' || s.aiConfig.apiKey.trim()))
  );

  useEffect(() => {
    let cancelled = false;
    void getVersion()
      .then(version => {
        if (!cancelled) setAppVersion(version);
      })
      .catch(() => {
        // Keep the package version fallback outside a Tauri runtime.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <aside
      className="flex flex-col w-[220px] flex-shrink-0 h-full pt-3 pb-4"
      style={{
        background: 'rgb(var(--sidebar-bg))',
        borderRight: '1px solid rgb(var(--overlay) / 0.08)',
        contain: 'layout style paint',
      }}
    >
      {/* Nav Items */}
      <nav className="flex flex-col gap-0.5 px-2 mt-2 flex-1">
        {NAV_ITEMS.map(item => {
          const isActive = active === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                if (item.id === 'discover') {
                  resetDiscover();
                } else {
                  onNavigate(item.id);
                }
              }}
              className={`
                flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium
                transition-all duration-150 text-left w-full
                ${isActive
                  ? 'bg-overlay/10 text-ink'
                  : 'text-ink/50 hover:text-ink/80 hover:bg-overlay/5'
                }
              `}
            >
              <span className={isActive ? 'text-accent' : 'text-current'}>
                {item.icon}
              </span>
              {item.label}
              {item.id === 'dashboard' && dashboardAlertCount > 0 && !isActive && (
                <span className="ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-warning/15 text-warning">
                  {dashboardAlertCount}
                </span>
              )}
              {item.id === 'updates' && updateCount > 0 && (
                <span className="ml-auto px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-accent/20 text-accent">
                  {updateCount}
                </span>
              )}
              {item.id === 'installed' && installedCount > 0 && !isActive && (
                <span className="ml-auto text-[11px] font-mono text-ink/30">
                  {installedCount}
                </span>
              )}
              {isActive && (
                <span
                  className="ml-auto w-1 h-5 rounded-full bg-accent"
                  style={{ marginRight: '-4px' }}
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Bottom: GetX self-update banner + AI Key + version badge */}
      <div className="px-3 mt-auto flex flex-col gap-2.5">
        {selfUpdateActive && (
          <button
            onClick={() => onNavigate('updates')}
            title="Open the Updates tab to install the GetX update"
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold bg-accent/15 text-accent border border-accent/30 hover:bg-accent/25 text-left transition-all"
          >
            <Download size={13} className="flex-shrink-0" />
            <span className="min-w-0 truncate">
              {selfUpdateStatus === 'ready'
                ? `Restart to update GetX ${selfUpdateVersion ?? ''}`
                : selfUpdateStatus === 'downloading'
                  ? `Downloading GetX ${selfUpdateVersion ?? ''}…`
                  : `Update GetX ${selfUpdateVersion ?? ''}`}
            </span>
          </button>
        )}
        <button
          onClick={() => setAiSettingsOpen(true)}
          title={aiConfigError ?? undefined}
          className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium bg-overlay/[0.04] hover:bg-overlay/[0.08] border border-overlay/[0.07] text-ink/70 hover:text-ink transition-all"
        >
          <KeyRound
            size={13}
            className={
              aiConfigError
                ? 'text-warning'
                : aiConfigured
                  ? 'text-success'
                  : 'text-ink/40'
            }
          />
          <span>AI Key</span>
          <span
            className={`ml-auto w-1.5 h-1.5 rounded-full ${
              aiConfigError
                ? 'bg-warning'
                : aiConfigured
                  ? 'bg-success'
                  : 'bg-overlay/20'
            }`}
          />
        </button>
        <span className="px-2 text-[10px] text-ink/20 font-mono">GetX v{appVersion}</span>
      </div>
    </aside>
  );
}
