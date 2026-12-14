import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { RotateCcw, X } from 'lucide-react';
import { useInstallStore } from '../store/installStore';

function normalizedInstalledName(name: string): string {
  return name
    .toLowerCase()
    .replace(/^(microsoft|google|adobe|openai)[\s._-]+/, '')
    .replace(/[^a-z0-9]/g, '');
}

function getButtonPhase(
  state: ReturnType<typeof useInstallStore.getState>,
  appId: string
) {
  const phase = state.phases[appId] ?? 'idle';
  if (phase === 'queued' || phase === 'downloading' || phase === 'verifying' || phase === 'installing') {
    return phase;
  }

  const app = state.mergedCatalog.find(item => item.id === appId);
  if (!app) return phase;

  const nameKey = normalizedInstalledName(app.name);
  const nameIsUnique =
    nameKey !== '' &&
    state.mergedCatalog.filter(item => normalizedInstalledName(item.name) === nameKey).length === 1;
  const isInstalled = Object.values(state.installedApps).some(installed =>
    installed.appId === appId ||
    installed.catalogId === appId ||
    Boolean(app.wingetId && installed.id.toLowerCase() === app.wingetId.toLowerCase()) ||
    (nameIsUnique && normalizedInstalledName(installed.name) === nameKey)
  );

  return isInstalled ? 'done' : phase;
}

interface GetButtonProps {
  appId: string;
  size?: 'sm' | 'md';
  wingetName?: string;
  wingetSource?: string | null;
}

function ProgressRing({ progress, size }: { progress: number; size: 'sm' | 'md' }) {
  const r = size === 'sm' ? 11 : 14;
  const circ = 2 * Math.PI * r;
  const offset = circ - (progress / 100) * circ;
  const dim = size === 'sm' ? 32 : 40;
  const c = dim / 2;

  return (
    <div className="relative flex items-center justify-center" style={{ width: dim, height: dim }}>
      <svg width={dim} height={dim} viewBox={`0 0 ${dim} ${dim}`}>
        <circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke="rgb(var(--overlay) / 0.12)"
          strokeWidth="2"
        />
        <circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          stroke="rgb(var(--accent))"
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${c} ${c})`}
          style={{ transition: 'stroke-dashoffset 0.15s linear' }}
        />
      </svg>
      <X
        size={size === 'sm' ? 10 : 12}
        strokeWidth={2.2}
        className="absolute text-ink/40 group-hover:text-ink/90 transition-colors"
      />
    </div>
  );
}

export default function GetButton({ appId, size = 'md', wingetName, wingetSource }: GetButtonProps) {
  const phase = useInstallStore(s => getButtonPhase(s, appId));
  const progress = useInstallStore(s => s.progress[appId] ?? 0);
  const startInstall = useInstallStore(s => s.startInstall);
  const startWingetInstall = useInstallStore(s => s.startWingetInstall);
  const cancelInstall = useInstallStore(s => s.cancelInstall);
  const openApp = useInstallStore(s => s.openApp);
  const [opening, setOpening] = useState(false);
  const openingRef = useRef(false);

  async function handleOpen() {
    if (openingRef.current) return;
    openingRef.current = true;
    setOpening(true);
    try {
      await openApp(appId, wingetName ? appId : undefined, wingetName);
    } finally {
      openingRef.current = false;
      setOpening(false);
    }
  }

  function triggerInstall() {
    if (wingetName) {
      startWingetInstall(appId, wingetName, wingetSource);
    } else {
      startInstall(appId);
    }
  }

  const isSm = size === 'sm';
  const baseClasses = isSm
    ? 'h-7 px-4 text-xs rounded-full'
    : 'h-9 px-6 text-sm rounded-full';

  const isWorking =
    phase === 'downloading' || phase === 'verifying' || phase === 'installing';

  return (
    <AnimatePresence mode="wait">
      {phase === 'idle' && (
        <motion.button
          key="get"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.15 }}
          onClick={e => {
            e.stopPropagation();
            triggerInstall();
          }}
          className={`
            ${baseClasses} font-semibold
            bg-accent text-ink
            hover:bg-blue-500 active:scale-95
            transition-all duration-150 flex-shrink-0
          `}
        >
          Get
        </motion.button>
      )}

      {phase === 'queued' && (
        <motion.button
          key="queued"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.15 }}
          title="Click to remove from queue"
          onClick={e => {
            e.stopPropagation();
            void cancelInstall(appId);
          }}
          className={`
            ${baseClasses} font-semibold
            bg-overlay/[0.06] text-ink/60 border border-overlay/[0.1]
            hover:bg-overlay/[0.12] hover:text-ink active:scale-95
            transition-all duration-150 flex-shrink-0
          `}
        >
          Queued
        </motion.button>
      )}

      {isWorking && (
        <motion.button
          key="ring"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          transition={{ duration: 0.2 }}
          title="Cancel installation"
          onClick={e => {
            e.stopPropagation();
            void cancelInstall(appId);
          }}
          className="group flex items-center justify-center flex-shrink-0"
        >
          <ProgressRing progress={progress} size={size} />
        </motion.button>
      )}

      {phase === 'error' && (
        <motion.button
          key="retry"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.15 }}
          onClick={e => {
            e.stopPropagation();
            triggerInstall();
          }}
          className={`
            ${baseClasses} font-semibold
            bg-warning/15 text-warning border border-warning/30
            hover:bg-warning/25 active:scale-95
            transition-all duration-150 flex-shrink-0 flex items-center gap-1.5
          `}
        >
          <RotateCcw size={isSm ? 11 : 13} strokeWidth={2} />
          Retry
        </motion.button>
      )}

      {phase === 'done' && (
        <motion.button
          key="open"
          initial={{ opacity: 0, scale: 0.9 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.9 }}
          transition={{ duration: 0.2 }}
          disabled={opening}
          onClick={e => {
            e.stopPropagation();
            void handleOpen();
          }}
          className={`
            ${baseClasses} font-semibold
            bg-success/15 text-success border border-success/30
            hover:bg-success/25 active:scale-95 disabled:opacity-60 disabled:cursor-default
            transition-all duration-150 flex-shrink-0 flex items-center gap-1.5
          `}
        >
          {opening ? (
            <span className="w-3 h-3 border-2 border-success/40 border-t-success rounded-full animate-spin-cw" />
          ) : (
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path
                d="M2 6l3 3 5-5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          )}
          {opening ? 'Opening…' : 'Open'}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
