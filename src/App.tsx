import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrent, onOpenUrl } from '@tauri-apps/plugin-deep-link';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, X } from 'lucide-react';
import TitleBar from './components/TitleBar';
import Sidebar from './components/Sidebar';
import FloatingStatusOverlay from './components/FloatingStatusOverlay';
import ShareModal from './components/ShareModal';
import PCCloneModal from './components/PCCloneModal';
import DeepLinkImportModal from './components/DeepLinkImportModal';
import AiSettingsModal from './components/AiSettingsModal';
import OnboardingModal from './components/OnboardingModal';
import DiscoverView from './views/DiscoverView';
import DashboardView from './views/DashboardView';
import StarterPacksView from './views/StarterPacksView';
import UpdatesView from './views/UpdatesView';
import InstalledView from './views/InstalledView';
import SettingsView from './views/SettingsView';
import { useReminderScheduler } from './hooks/useReminderScheduler';
import { useSelfUpdateStore } from './store/selfUpdateStore';
import { useAutoUpdateScanner } from './hooks/useAutoUpdateScanner';
import { useInstallStore, type NavSection } from './store/installStore';
import { decodeShareInput } from './utils/shareCodec';

export default function App() {
  const activeNav = useInstallStore(s => s.activeNav);
  const setActiveNav = useInstallStore(s => s.setActiveNav);

  const initialize = useInstallStore(s => s.initialize);
  const initialized = useInstallStore(s => s.initialized);
  const wingetStatus = useInstallStore(s => s.wingetStatus);
  const wingetBannerDismissed = useInstallStore(s => s.wingetBannerDismissed);
  const dismissWingetBanner = useInstallStore(s => s.dismissWingetBanner);
  const pushToast = useInstallStore(s => s.pushToast);
  const onboardingCompleted = useInstallStore(s => s.onboardingCompleted);
  const uiConfigLoaded = useInstallStore(s => s.uiConfigLoaded);
  const setOnboardingOpen = useInstallStore(s => s.setOnboardingOpen);

  const shareModal = useInstallStore(s => s.shareModal);
  const openShareModal = useInstallStore(s => s.openShareModal);
  const closeShareModal = useInstallStore(s => s.closeShareModal);
  const pcCloneOpen = useInstallStore(s => s.pcCloneOpen);
  const setPcCloneOpen = useInstallStore(s => s.setPcCloneOpen);
  const importModal = useInstallStore(s => s.importModal);
  const openImportModal = useInstallStore(s => s.openImportModal);
  const closeImportModal = useInstallStore(s => s.closeImportModal);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // First-run onboarding: open once the persisted config has loaded and the
  // onboarding_completed flag is false. uiConfigLoaded guards against the
  // not-yet-loaded default (false) popping the guide on every launch.
  // Fires at most once per launch so "Reset guide" in Settings doesn't pop
  // the modal open mid-session.
  const onboardingAutoOpened = useRef(false);
  useEffect(() => {
    if (
      initialized &&
      uiConfigLoaded &&
      !onboardingCompleted &&
      !onboardingAutoOpened.current
    ) {
      onboardingAutoOpened.current = true;
      setOnboardingOpen(true);
    }
  }, [initialized, uiConfigLoaded, onboardingCompleted, setOnboardingOpen]);

  useEffect(() => {
    function handleIncomingUrls(urls: string[]) {
      for (const url of urls) {
        if (url.toLowerCase().startsWith('getx://')) {
          try {
            const decoded = decodeShareInput(url);
            openImportModal(decoded);
          } catch (err) {
            pushToast({
              message: `Invalid getx:// link: ${err instanceof Error ? err.message : String(err)}`,
              type: 'error',
            });
          }
          break;
        }
      }
    }

    getCurrent()
      .then(urls => {
        if (urls && urls.length > 0) handleIncomingUrls(urls);
      })
      .catch(() => {});

    let unlistenOpenUrl: (() => void) | null = null;
    onOpenUrl(urls => {
      handleIncomingUrls(urls);
    })
      .then(fn => {
        unlistenOpenUrl = fn;
      })
      .catch(() => {});

    let unlistenSingleInstance: (() => void) | null = null;
    listen<string>('deep-link-url', event => {
      handleIncomingUrls([event.payload]);
    })
      .then(fn => {
        unlistenSingleInstance = fn;
      })
      .catch(() => {});

    return () => {
      if (unlistenOpenUrl) unlistenOpenUrl();
      if (unlistenSingleInstance) unlistenSingleInstance();
    };
  }, [openImportModal, pushToast]);

  useReminderScheduler();
  useAutoUpdateScanner();

  // Stage 4: silent self-update check shortly after launch, then re-check
  // every 6 hours while the app runs (also hidden to tray). Failures
  // (offline, GitHub unreachable, bad manifest) are swallowed here on
  // purpose — the user only sees anything when an update actually exists.
  // When the window is hidden, an available update installs + relaunches
  // automatically (see selfUpdateStore).
  useEffect(() => {
    const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
    const t = setTimeout(() => {
      void useSelfUpdateStore.getState().check({ silent: true });
    }, 8000);
    const interval = setInterval(() => {
      void useSelfUpdateStore.getState().check({ silent: true });
    }, SIX_HOURS_MS);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
    };
  }, []);

  const showWingetBanner =
    wingetStatus !== null && !wingetStatus.available && !wingetBannerDismissed;

  return (
    <div
      className="relative flex flex-col w-screen h-screen overflow-hidden bg-canvas"
      style={{ borderRadius: 10, overflow: 'hidden' }}
    >
      {/* Custom title bar */}
      <TitleBar />

      {/* Main layout */}
      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <Sidebar active={activeNav} onNavigate={id => setActiveNav(id as NavSection)} />

        {/* Content area */}
        <main className="flex-1 flex flex-col overflow-hidden bg-canvas">
          <AnimatePresence>
            {showWingetBanner && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2 }}
                className="mx-8 mt-4 px-4 py-2.5 rounded-xl bg-warning/10 border border-warning/25 flex items-center gap-3 flex-shrink-0"
              >
                <AlertTriangle size={15} className="text-warning flex-shrink-0" />
                <p className="text-xs text-ink/80 flex-1">
                  WinGet was not detected on this system. Standard installer packages require{' '}
                  <span className="font-semibold text-ink">App Installer (winget)</span>; portable ZIP utilities remain available.
                </p>
                <button
                  onClick={dismissWingetBanner}
                  aria-label="Dismiss warning"
                  className="text-ink/40 hover:text-ink transition-colors p-1"
                >
                  <X size={14} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex-1 overflow-hidden">
            {activeNav === 'dashboard' && <DashboardView />}
            {activeNav === 'discover' && <DiscoverView />}
            {activeNav === 'packs' && <StarterPacksView />}
            {activeNav === 'updates' && <UpdatesView />}
            {activeNav === 'installed' && <InstalledView />}
            {activeNav === 'settings' && <SettingsView />}
          </div>
        </main>
      </div>

      <FloatingStatusOverlay />

      {/* Global Share, PC Clone, and Deep-Link Import Modals */}
      <ShareModal
        isOpen={Boolean(shareModal)}
        onClose={closeShareModal}
        title={shareModal?.title ?? ''}
        apps={shareModal?.apps ?? []}
        isSingleApp={shareModal?.isSingleApp}
      />
      <PCCloneModal
        isOpen={pcCloneOpen}
        onClose={() => setPcCloneOpen(false)}
        onShare={(title, apps) => openShareModal(title, apps, false)}
      />
      <DeepLinkImportModal
        isOpen={importModal.open}
        initialPayload={importModal.payload}
        onClose={closeImportModal}
      />
      <AiSettingsModal />
      <OnboardingModal />
    </div>
  );
}
