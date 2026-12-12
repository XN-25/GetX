import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  LayoutGrid,
  Monitor,
  Moon,
  Package,
  Power,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  XCircle,
  Zap,
} from 'lucide-react';
import { useInstallStore } from '../store/installStore';
import type { AiConfig, AiProvider, ThemePreference, UpdateMode, UpdateSchedule } from '../types/catalog';
import appIconUrl from '../../src-tauri/icons/app-icon-squircle.png';

const STEPS = [
  'Welcome',
  'Theme',
  'Finding apps',
  'Basic use',
  'Sharing',
  'Updates',
  'Check schedule',
  'Startup',
  'AI (optional)',
  'Done',
] as const;

const THEME_PREVIEWS: Array<{
  id: ThemePreference;
  label: string;
  icon: typeof Sun;
  hint: string;
}> = [
  { id: 'dark', label: 'Dark', icon: Moon, hint: 'The original GetX look' },
  { id: 'light', label: 'Light', icon: Sun, hint: 'Soft off-white canvas' },
  { id: 'system', label: 'System', icon: Monitor, hint: 'Follows Windows app mode' },
];

const AI_PROVIDERS: Array<{ id: AiProvider; label: string }> = [
  { id: 'gemini', label: 'Gemini' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'ollama', label: 'Ollama' },
  { id: 'custom', label: 'Custom' },
];

const AI_DEFAULT_MODEL: Record<AiProvider, string> = {
  gemini: 'gemini-3.5-flash-lite',
  openai: 'gpt-6.1-terra',
  anthropic: 'claude-sonnet-5-5',
  ollama: 'gemma4:31b',
  custom: 'gpt-4o-mini',
};

const AI_DEFAULT_BASE_URL: Partial<Record<AiProvider, string>> = {
  ollama: 'http://localhost:11434/v1',
  custom: 'https://openrouter.ai/api/v1',
};

/** Welcome-step highlight cards (step content only — no behavior). */
const WELCOME_HIGHLIGHTS: Array<{
  icon: typeof Compass;
  title: string;
  description: string;
}> = [
  {
    icon: Compass,
    title: 'Discover',
    description: 'Search curated apps and the full WinGet catalog.',
  },
  {
    icon: Layers,
    title: 'Starter Packs',
    description: 'Install a full set of apps in one click, or share your own.',
  },
  {
    icon: ShieldCheck,
    title: 'Stay safe and updated',
    description: 'Check signing status and keep apps up to date.',
  },
];

function StepIcon({ step, className }: { step: number; className?: string }) {
  const icons = [Download, Sun, Search, Package, Share2, RefreshCw, Clock, Power, Sparkles, Check];
  const Icon = icons[step] ?? Check;
  return <Icon size={22} strokeWidth={1.75} className={className} />;
}

/** Onboarding "Updates" step options (same setting the Updates feature reads). */
const ONBOARDING_MODE_OPTIONS: Array<{ id: UpdateMode; label: string; hint: string }> = [
  {
    id: 'notify',
    label: 'Notify only',
    hint: 'GetX tells you when updates are available; you install them.',
  },
  {
    id: 'autoUpdate',
    label: 'Auto-update',
    hint: 'New versions install automatically in the background.',
  },
  {
    id: 'never',
    label: 'Manual',
    hint: 'No automatic checks — update apps yourself from the Updates tab.',
  },
];

/** Onboarding "Check schedule" step options (same setting the scanner reads). */
const ONBOARDING_SCHEDULE_OPTIONS: Array<{ id: UpdateSchedule; label: string; hint: string }> = [
  { id: 'onLaunch', label: 'On app launch', hint: 'Check when GetX starts' },
  { id: 'daily', label: 'Daily', hint: 'Check once a day' },
  { id: 'weekly', label: 'Weekly', hint: 'Check once a week' },
  { id: 'monthly', label: 'Monthly', hint: 'Check once a month' },
  { id: 'manual', label: 'Manual only', hint: 'Only when you click "Check now"' },
];

export default function OnboardingModal() {
  const open = useInstallStore(s => s.onboardingOpen);
  const setOnboardingOpen = useInstallStore(s => s.setOnboardingOpen);
  const completeOnboarding = useInstallStore(s => s.completeOnboarding);
  const theme = useInstallStore(s => s.theme);
  const setTheme = useInstallStore(s => s.setTheme);
  const saveAiConfig = useInstallStore(s => s.saveAiConfig);
  const pushToast = useInstallStore(s => s.pushToast);
  const updatePrefs = useInstallStore(s => s.updatePrefs);
  const setGlobalUpdateMode = useInstallStore(s => s.setGlobalUpdateMode);
  const setUpdateSchedule = useInstallStore(s => s.setUpdateSchedule);

  const [step, setStep] = useState(0);
  const [aiDraft, setAiDraft] = useState<AiConfig>({
    provider: 'gemini',
    apiKey: '',
    model: AI_DEFAULT_MODEL.gemini,
    baseUrl: '',
    enableWebGrounding: false,
  });
  const [showKey, setShowKey] = useState(false);
  const [aiTest, setAiTest] = useState<{ ok: boolean; msg: string } | null>(null);
  const [aiBusy, setAiBusy] = useState<'save' | 'test' | null>(null);
  // Startup step: mirrors the OS autostart state while the modal is open.
  const [autostartChecked, setAutostartChecked] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  // Start (or restart) from step 1 whenever the modal opens, and prefill the
  // AI step from the stored config. The API key lives only in Rust-side
  // storage (AppData), never in localStorage or the draft beyond this modal.
  // Read aiConfig via getState() instead of subscribing: saveAiConfig updates
  // the store's aiConfig mid-session, and a subscription here would re-run
  // this effect while the modal is open, jumping back to step 1.
  useEffect(() => {
    if (!open) return;
    const stored = useInstallStore.getState().aiConfig;
    setStep(0);
    setAiTest(null);
    setScheduleError(null);
    // Preselect launch-on-sign-in for first run, but do not change the OS
    // setting until the user reaches and confirms the Startup step.
    let cancelled = false;
    const defaultAutostart = !useInstallStore.getState().onboardingCompleted;
    setAutostartChecked(defaultAutostart);
    setAutostartBusy(true);
    void (async () => {
      try {
        const alreadyEnabled = await isEnabled();
        if (!cancelled) setAutostartChecked(alreadyEnabled || defaultAutostart);
      } catch (err) {
        if (!cancelled) {
          setAutostartChecked(false);
          pushToast({
            message: `Could not read launch on sign-in setting: ${typeof err === 'string' ? err : String(err)}`,
            type: 'error',
          });
        }
      } finally {
        if (!cancelled) setAutostartBusy(false);
      }
    })();
    setAiDraft(prev =>
      stored
        ? { ...stored }
        : {
            ...prev,
            provider: 'gemini',
            model: AI_DEFAULT_MODEL.gemini,
            baseUrl: '',
          }
    );
    return () => {
      cancelled = true;
    };
  }, [open, pushToast]);

  const skip = useCallback(() => {
    // Escape / Skip complete onboarding so the guide does not reopen on the
    // next launch; it stays reachable via "Replay guide" in Settings.
    void completeOnboarding();
  }, [completeOnboarding]);

  const applyAutostartPreference = useCallback(async () => {
    if (autostartBusy) return false;
    setAutostartBusy(true);
    try {
      const alreadyEnabled = await isEnabled();
      if (autostartChecked !== alreadyEnabled) {
        if (autostartChecked) await enable();
        else await disable();
      }
      return true;
    } catch (err) {
      pushToast({
        message: `Could not ${autostartChecked ? 'enable' : 'disable'} launch on sign-in: ${typeof err === 'string' ? err : String(err)}`,
        type: 'error',
      });
      return false;
    } finally {
      setAutostartBusy(false);
    }
  }, [autostartBusy, autostartChecked, pushToast]);

  const goNext = useCallback(async () => {
    if (step === 6 && !ONBOARDING_SCHEDULE_OPTIONS.some(option => option.id === updatePrefs.schedule)) {
      setScheduleError('Choose a check schedule before continuing.');
      return;
    }
    if (step === 7 && !(await applyAutostartPreference())) return;
    setScheduleError(null);
    setStep(current => Math.min(current + 1, STEPS.length - 1));
  }, [step, updatePrefs.schedule, applyAutostartPreference]);
  const goBack = useCallback(() => setStep(s => Math.max(s - 1, 0)), []);

  const goToStep = useCallback(async (target: number) => {
    const scheduleSelected = ONBOARDING_SCHEDULE_OPTIONS.some(
      option => option.id === updatePrefs.schedule
    );
    if (target > 6 && !scheduleSelected) {
      setStep(6);
      setScheduleError('Choose a check schedule before continuing.');
      return;
    }
    if (step === 7 && target > 7 && !(await applyAutostartPreference())) return;
    setScheduleError(null);
    setStep(target);
  }, [step, updatePrefs.schedule, applyAutostartPreference]);

  // Keyboard: Escape skips, arrow keys move between steps.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        skip();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, skip, goNext, goBack]);

  function handleProviderChange(provider: AiProvider) {
    setAiDraft(prev => ({
      ...prev,
      provider,
      model: AI_DEFAULT_MODEL[provider],
      baseUrl: AI_DEFAULT_BASE_URL[provider] ?? '',
    }));
    setAiTest(null);
  }

  async function handleAiSaveAndTest() {
    setAiBusy('save');
    setAiTest(null);
    try {
      await saveAiConfig(aiDraft);
      setAiBusy('test');
      const msg = await invoke<string>('test_ai_connection', { config: aiDraft });
      setAiTest({ ok: true, msg });
      pushToast({ message: 'AI provider saved and connection tested', type: 'info' });
    } catch (err) {
      setAiTest({ ok: false, msg: typeof err === 'string' ? err : String(err) });
    } finally {
      setAiBusy(null);
    }
  }

  async function handleAutostartToggle(next: boolean) {
    if (autostartBusy) return;
    setAutostartBusy(true);
    setAutostartChecked(next);
    try {
      if (next) {
        await enable();
      } else {
        await disable();
      }
    } catch (err) {
      setAutostartChecked(!next);
      pushToast({
        message: `Could not ${next ? 'enable' : 'disable'} launch on sign-in: ${
          typeof err === 'string' ? err : String(err)
        }`,
        type: 'error',
      });
    } finally {
      setAutostartBusy(false);
    }
  }

  const isLast = step === STEPS.length - 1;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          // Backdrop click intentionally does nothing: the first-run guide
          // ends via an explicit button or Escape.
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
        >
          <motion.div
            ref={cardRef}
            role="dialog"
            aria-modal="true"
            aria-label={`Getting started: ${STEPS[step]}`}
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18 }}
            className="w-full max-w-xl rounded-[22px] bg-surface border border-overlay/[0.1] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-overlay/[0.08]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center flex-shrink-0">
                  <StepIcon step={step} className="text-accent" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-ink leading-tight">
                    {STEPS[step]}
                  </h2>
                  <p className="text-[11px] text-muted">
                    Step {step + 1} of {STEPS.length}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={skip}
                className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink hover:bg-overlay/[0.06] transition-colors flex-shrink-0"
              >
                Skip
              </button>
            </div>

            {/* Step indicator dots */}
            <div className="flex items-center justify-center gap-1.5 pt-4">
              {STEPS.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => goToStep(i)}
                  aria-label={`Go to step ${i + 1}: ${label}`}
                  aria-current={i === step}
                  className={`h-2 rounded-full transition-all duration-200 ${
                    i === step
                      ? 'w-5 bg-accent'
                      : 'w-2 bg-overlay/[0.15] hover:bg-overlay/[0.3]'
                  }`}
                />
              ))}
            </div>

            {/* Body — min-height sized so the taller Welcome step does not
                change the modal height when moving between steps */}
            <div className="px-6 py-5 min-h-[336px] max-h-[55vh] overflow-y-auto scroll-container">
              {step === 0 && (
                <div className="flex flex-col items-center text-center gap-5 pt-2 pb-1">
                  {/* Hero: app icon in a soft tile with a subtle accent glow */}
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={
                      reduceMotion ? { duration: 0 } : { duration: 0.35, ease: 'easeOut' }
                    }
                    className="flex flex-col items-center gap-3"
                  >
                    <div className="relative">
                      <div
                        aria-hidden="true"
                        className="absolute -inset-2 rounded-[24px] bg-accent/15 blur-xl pointer-events-none"
                      />
                      <div className="relative w-16 h-16 flex items-center justify-center">
                        {/* The squircle PNG carries its own shape and
                            transparent corners — no frame or tile needed. */}
                        <img
                          src={appIconUrl}
                          alt="GetX app icon"
                          draggable={false}
                          className="w-16 h-16 object-contain"
                        />
                      </div>
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-ink tracking-tight">
                        Welcome to GetX
                      </h3>
                      <p className="text-sm text-muted mt-1">
                        Find, install and maintain your Windows apps in one place.
                      </p>
                    </div>
                  </motion.div>

                  {/* Highlight cards */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full">
                    {WELCOME_HIGHLIGHTS.map((item, i) => {
                      const Icon = item.icon;
                      return (
                        <motion.div
                          key={item.title}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={
                            reduceMotion
                              ? { duration: 0 }
                              : {
                                  duration: 0.35,
                                  delay: 0.06 * (i + 1),
                                  ease: 'easeOut',
                                }
                          }
                          className="rounded-2xl bg-inset border border-overlay/[0.08] p-3.5 text-left flex items-start gap-2.5"
                        >
                          <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/20 flex items-center justify-center flex-shrink-0">
                            <Icon size={15} strokeWidth={1.75} className="text-accent" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-ink">
                              {item.title}
                            </div>
                            <div className="text-[11px] text-muted leading-snug mt-0.5">
                              {item.description}
                            </div>
                          </div>
                        </motion.div>
                      );
                    })}
                  </div>

                  <p className="text-xs text-muted">
                    This quick guide takes about a minute. You can skip any time.
                  </p>
                </div>
              )}

              {step === 1 && (
                <div>
                  <p className="text-xs text-muted mb-4 text-center">
                    Click a card to try it live — your choice is saved instantly.
                  </p>
                  <div className="grid grid-cols-3 gap-3">
                    {THEME_PREVIEWS.map(preview => {
                      const Icon = preview.icon;
                      const selected = theme === preview.id;
                      return (
                        <button
                          key={preview.id}
                          type="button"
                          onClick={() => void setTheme(preview.id)}
                          aria-pressed={selected}
                          className={`rounded-2xl p-3 flex flex-col items-center gap-2 border transition-all duration-150 ${
                            selected
                              ? 'border-accent bg-accent/[0.08]'
                              : 'border-overlay/[0.1] bg-inset hover:border-overlay/[0.25]'
                          }`}
                        >
                          {/* Mini preview: setting data-theme on this subtree
                              re-resolves the CSS variables, so only semantic
                              tokens are used (System shows the OS scheme). */}
                          <div
                            data-theme={preview.id}
                            className="w-full h-14 rounded-lg border border-overlay/[0.08] overflow-hidden flex flex-col bg-canvas"
                          >
                            <div className="h-2.5 m-1.5 mb-0 rounded-sm bg-ink/20" />
                            <div className="flex-1 m-1.5 mt-1 rounded-sm bg-ink/10" />
                          </div>
                          <span className="text-xs font-semibold text-ink flex items-center gap-1">
                            <Icon size={12} />
                            {preview.label}
                          </span>
                          <span className="text-[10px] text-muted text-center leading-tight">
                            {preview.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    Use the <span className="font-semibold text-ink">Discover</span>{' '}
                    search bar at the top: type an app name and results appear as you
                    type.
                  </p>
                  <div className="rounded-xl bg-inset border border-overlay/[0.08] px-3.5 py-2.5 flex items-center gap-2.5">
                    <Search size={14} className="text-ink/40 flex-shrink-0" />
                    <span className="text-xs text-ink/40">
                      Search 1,000+ apps…
                    </span>
                  </div>
                  <ul className="text-xs text-muted leading-relaxed flex flex-col gap-1.5 list-disc pl-4">
                    <li>
                      <span className="text-ink/80 font-medium">Curated apps</span>{' '}
                      appear first, with verified safety info.
                    </li>
                    <li>
                      Then live <span className="text-ink/80 font-medium">WinGet results</span>{' '}
                      from the whole community repository.
                    </li>
                    <li>Clicking any result opens its detail page.</li>
                  </ul>
                </div>
              )}

              {step === 3 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    On every app page you get one-click actions:
                  </p>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {[
                      ['Get', 'Installs the app via WinGet or a portable ZIP'],
                      ['Open', 'Launches an installed app'],
                      ['Update', 'Upgrades to the latest version'],
                      ['Uninstall', 'Removes the app cleanly'],
                    ].map(([title, desc]) => (
                      <div
                        key={title}
                        className="rounded-xl bg-inset border border-overlay/[0.08] px-3 py-2.5"
                      >
                        <div className="font-semibold text-ink mb-0.5">{title}</div>
                        <div className="text-muted leading-snug">{desc}</div>
                      </div>
                    ))}
                  </div>
                  <ul className="text-xs text-muted leading-relaxed flex flex-col gap-1.5 list-disc pl-4">
                    <li>
                      <span className="text-ink/80 font-medium">Starter Packs</span>{' '}
                      install curated bundles of apps in one click.
                    </li>
                    <li>
                      The <span className="text-ink/80 font-medium">Installed</span>{' '}
                      and <span className="text-ink/80 font-medium">Updates</span>{' '}
                      tabs manage everything you have.
                    </li>
                    <li>
                      The <span className="text-ink/80 font-medium">Dashboard</span>{' '}
                      checks app security and flags unused apps.
                    </li>
                  </ul>
                </div>
              )}

              {step === 4 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    Share your setup with other GetX users:
                  </p>
                  <div className="rounded-xl bg-inset border border-overlay/[0.08] px-3.5 py-3 flex flex-col gap-2">
                    <div className="text-xs font-semibold text-ink">
                      GetX links
                    </div>
                    <code className="text-[11px] font-mono text-accent bg-overlay/[0.04] rounded-md px-2 py-1 w-fit">
                      getx://pack?apps=...
                    </code>
                    <div className="text-xs font-semibold text-ink pt-1">
                      Copyable terminal command
                    </div>
                    <code className="text-[11px] font-mono text-ink/70 bg-overlay/[0.04] rounded-md px-2 py-1 w-fit">
                      winget install App1 &amp;&amp; winget install App2
                    </code>
                  </div>
                  <p className="text-xs text-muted leading-relaxed">
                    <span className="text-ink/80 font-medium">Custom Packs</span> let
                    you group your favorite apps into a shareable bundle.
                  </p>
                </div>
              )}

              {step === 5 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    How should GetX handle updates? You can change this any time
                    in <span className="font-semibold text-ink">Settings</span>{' '}
                    or per app in the <span className="font-semibold text-ink">Updates</span> tab.
                  </p>
                  <div className="flex flex-col gap-2">
                    {ONBOARDING_MODE_OPTIONS.map(option => {
                      const selected = updatePrefs.defaultMode === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => void setGlobalUpdateMode(option.id)}
                          aria-pressed={selected}
                          className={`text-left rounded-xl px-3.5 py-2.5 border transition-all duration-150 ${
                            selected
                              ? 'border-accent bg-accent/[0.08]'
                              : 'border-overlay/[0.1] bg-inset hover:border-overlay/[0.25]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5">
                            {option.id === 'autoUpdate' && (
                              <Zap size={12} strokeWidth={2.25} className="text-accent" />
                            )}
                            <span className="text-xs font-semibold text-ink">{option.label}</span>
                          </div>
                          <div className="text-[11px] text-muted leading-snug mt-0.5">
                            {option.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {step === 6 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    How often should GetX check for new versions? A check that
                    comes due while GetX is closed runs shortly after the next
                    launch.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {ONBOARDING_SCHEDULE_OPTIONS.map(option => {
                      const selected = updatePrefs.schedule === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          onClick={() => {
                            setScheduleError(null);
                            void setUpdateSchedule(option.id);
                          }}
                          aria-pressed={selected}
                          className={`rounded-xl px-3.5 py-2.5 text-left border transition-all duration-150 ${
                            selected
                              ? 'border-accent bg-accent/[0.08]'
                              : 'border-overlay/[0.1] bg-inset hover:border-overlay/[0.25]'
                          }`}
                        >
                          <div className="text-xs font-semibold text-ink">{option.label}</div>
                          <div className="text-[11px] text-muted leading-snug mt-0.5">
                            {option.hint}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                  {scheduleError && (
                    <p role="alert" className="text-xs text-warning">
                      {scheduleError}
                    </p>
                  )}
                </div>
              )}

              {step === 7 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    GetX can run quietly in the system tray so scheduled checks
                    keep working in the background.
                  </p>
                  <label
                    className={`flex items-center justify-between gap-4 rounded-xl px-3.5 py-3 border cursor-pointer select-none transition-all duration-150 ${
                      autostartChecked
                        ? 'border-accent bg-accent/[0.08]'
                        : 'border-overlay/[0.1] bg-inset hover:border-overlay/[0.25]'
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold text-ink">
                        Start GetX with Windows
                      </span>
                      <span className="block text-[11px] text-muted leading-snug mt-0.5">
                        Launches quietly in the tray when you sign in; click the
                        tray icon to open it. Change this any time in Settings.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={autostartChecked}
                      disabled={autostartBusy}
                      onChange={e => void handleAutostartToggle(e.target.checked)}
                      className="h-4 w-4 accent-accent cursor-pointer flex-shrink-0"
                    />
                  </label>
                </div>
              )}

              {step === 8 && (
                <div className="flex flex-col gap-3 pt-1">
                  <p className="text-sm text-ink/85 leading-relaxed">
                    GetX AI is <span className="font-semibold text-ink">bring-your-own-key</span>:{' '}
                    your key is stored locally and AI only runs when{' '}
                    <span className="font-semibold text-ink">you click a button</span>.
                  </p>
                  <div className="rounded-xl bg-inset border border-overlay/[0.08] px-3.5 py-3 text-xs text-muted leading-relaxed flex flex-col gap-1.5">
                    <div className="flex gap-2">
                      <Sparkles size={13} className="text-ai-ink flex-shrink-0 mt-0.5" />
                      <span>
                        <span className="text-ink/80 font-medium">AI Compare</span> on
                        an app page: pros, cons and a comparison against its best
                        alternative.
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <Search size={13} className="text-ai-ink flex-shrink-0 mt-0.5" />
                      <span>
                        <span className="text-ink/80 font-medium">Ask AI</span> next to
                        the search bar (appears after typing): finds apps from a
                        plain-language request.
                      </span>
                    </div>
                  </div>

                  {/* Mini provider picker */}
                  <div>
                    <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                      Provider
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {AI_PROVIDERS.map(p => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleProviderChange(p.id)}
                          className={`h-7 px-3 rounded-full text-xs font-medium transition-all ${
                            aiDraft.provider === p.id
                              ? 'bg-ink text-canvas font-semibold'
                              : 'bg-overlay/[0.05] text-ink/60 hover:text-ink'
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {aiDraft.provider !== 'ollama' && (
                    <div>
                      <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                        API key
                      </label>
                      <div className="relative">
                        <KeyRound
                          size={13}
                          className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/30 pointer-events-none"
                        />
                        <input
                          type={showKey ? 'text' : 'password'}
                          value={aiDraft.apiKey}
                          onChange={e =>
                            setAiDraft(prev => ({ ...prev, apiKey: e.target.value }))
                          }
                          placeholder="Paste your key (stored locally, never synced)"
                          className="w-full h-9 pl-8 pr-9 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink placeholder:text-ink/25 focus:outline-none focus:border-accent"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey(s => !s)}
                          aria-label={showKey ? 'Hide key' : 'Show key'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink/35 hover:text-ink/70"
                        >
                          {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </div>
                  )}

                  {aiTest && (
                    <div
                      className={`flex items-start gap-2 px-3 py-2 rounded-xl text-xs border ${
                        aiTest.ok
                          ? 'bg-success/10 border-success/25 text-success'
                          : 'bg-warning/10 border-warning/25 text-ink/80'
                      }`}
                    >
                      {aiTest.ok ? (
                        <CheckCircle2 size={13} className="mt-0.5 flex-shrink-0" />
                      ) : (
                        <XCircle size={13} className="mt-0.5 flex-shrink-0 text-warning" />
                      )}
                      <span className="break-words">{aiTest.msg}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleAiSaveAndTest()}
                    disabled={aiBusy !== null || (aiDraft.provider !== 'ollama' && !aiDraft.apiKey.trim())}
                    className="h-8 px-4 rounded-full text-xs font-semibold bg-accent text-canvas hover:opacity-90 disabled:opacity-40 transition-all w-fit"
                  >
                    {aiBusy === 'save' ? 'Saving…' : aiBusy === 'test' ? 'Testing…' : 'Save and Test'}
                  </button>
                </div>
              )}

              {step === 9 && (
                <div className="flex flex-col items-center text-center gap-4 pt-6">
                  <LayoutGrid size={36} className="text-accent" strokeWidth={1.5} />
                  <p className="text-sm text-ink/85 leading-relaxed max-w-sm">
                    You're all set. Start in{' '}
                    <span className="font-semibold text-ink">Discover</span> to find
                    your first apps, or revisit this guide any time from{' '}
                    <span className="font-semibold text-ink">Settings</span>.
                  </p>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-overlay/[0.08] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={goBack}
                disabled={step === 0}
                className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink hover:bg-overlay/[0.06] disabled:opacity-30 disabled:pointer-events-none transition-colors"
              >
                Back
              </button>

              {step === STEPS.length - 1 ? (
                <button
                  type="button"
                  onClick={async () => {
                    if (!(await applyAutostartPreference())) return;
                    await completeOnboarding();
                  }}
                  className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-canvas hover:opacity-90 transition-all flex items-center gap-1.5"
                >
                  <Check size={13} />
                  Start exploring
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  {step === 8 && (
                    <button
                      type="button"
                      onClick={goNext}
                      className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink"
                    >
                      Skip, I'll do this later
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={goNext}
                    className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-canvas hover:opacity-90 transition-all"
                  >
                    {step === STEPS.length - 2 ? 'Finish' : 'Next'}
                  </button>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
