import { Settings as SettingsIcon } from 'lucide-react';
import { useInstallStore } from '../store/installStore';
import type { ThemePreference } from '../types/catalog';

const THEME_OPTIONS: Array<{ id: ThemePreference; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
];

export default function SettingsView() {
  const theme = useInstallStore(s => s.theme);
  const setTheme = useInstallStore(s => s.setTheme);
  const setOnboardingOpen = useInstallStore(s => s.setOnboardingOpen);
  const resetOnboarding = useInstallStore(s => s.resetOnboarding);
  const pushToast = useInstallStore(s => s.pushToast);

  return (
    <div
      className="scroll-container flex flex-col h-full overflow-y-auto px-8 pt-7 pb-10"
      style={{
        scrollbarWidth: 'thin',
        scrollbarColor: 'var(--scrollbar-color) transparent',
      }}
    >
      <div className="mb-6">
        <h1 className="text-4xl font-bold text-ink tracking-tight mb-1">
          Settings
        </h1>
        <p className="text-muted text-sm">
          Appearance and application preferences.
        </p>
      </div>

      {/* Theme */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08] mb-5">
        <div className="flex items-center gap-2 mb-4">
          <SettingsIcon size={15} className="text-ink/[0.6]" strokeWidth={1.75} />
          <h2 className="text-sm font-semibold text-ink">Theme</h2>
        </div>

        <div className="flex items-center gap-1.5">
          {THEME_OPTIONS.map(option => (
            <button
              key={option.id}
              onClick={() => void setTheme(option.id)}
              aria-pressed={theme === option.id}
              className={`h-8 px-4 rounded-full text-xs font-medium transition duration-150 ${
                theme === option.id
                  ? 'bg-ink text-canvas font-semibold'
                  : 'bg-overlay/[0.05] text-ink/[0.55] hover:text-ink hover:bg-overlay/[0.1]'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-muted mt-3">
          System follows the Windows app mode and updates automatically.
        </p>
      </div>

      {/* Onboarding */}
      <div className="rounded-2xl p-5 bg-surface border border-overlay/[0.08]">
        <h2 className="text-sm font-semibold text-ink mb-1">Getting started</h2>
        <p className="text-xs text-muted mb-3">
          Replay the walkthrough of GetX basics, or reset the first-run flag for
          testing.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOnboardingOpen(true)}
            title="Opens the onboarding guide from step 1"
            className="h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/[0.8] border border-overlay/[0.1] hover:bg-overlay/[0.12] hover:text-ink transition-colors"
          >
            Replay guide
          </button>
          <button
            type="button"
            onClick={() => {
              void resetOnboarding();
              pushToast({
                message: 'Guide reset — it will appear on the next launch.',
                type: 'info',
              });
            }}
            title="Sets onboarding_completed to false so the guide shows on next launch"
            className="h-8 px-4 rounded-full text-xs font-medium bg-warning/10 text-warning border border-warning/25 hover:bg-warning/20 transition-colors"
          >
            Reset guide (testing)
          </button>
        </div>
      </div>
    </div>
  );
}
