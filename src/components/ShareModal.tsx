import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy, Link2, Terminal, X } from 'lucide-react';
import {
  encodePackLink,
  encodeSingleAppLink,
  generateCmdCommand,
  generatePowerShellCommand,
  type ShareAppRef,
} from '../utils/shareCodec';

interface ShareModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  apps: ShareAppRef[];
  isSingleApp?: boolean;
}

type ShareTab = 'link' | 'cli';

export default function ShareModal({
  isOpen,
  onClose,
  title,
  apps,
  isSingleApp = false,
}: ShareModalProps) {
  const [tab, setTab] = useState<ShareTab>('link');
  const [cliMode, setCliMode] = useState<'cmd' | 'ps'>('cmd');
  const [copied, setCopied] = useState(false);

  const shareLink = useMemo(() => {
    if (isSingleApp && apps.length === 1) {
      return encodeSingleAppLink(apps[0].id, apps[0].name);
    }
    return encodePackLink(title, apps);
  }, [isSingleApp, apps, title]);

  const cliCommand = useMemo(
    () => (cliMode === 'cmd' ? generateCmdCommand(apps) : generatePowerShellCommand(apps)),
    [cliMode, apps]
  );

  function handleCopy(text: string) {
    void navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-6"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18 }}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-lg rounded-[22px] bg-surface border border-overlay/[0.1] shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-overlay/[0.08]">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-ink truncate">
                  Share {title}
                </h2>
                <p className="text-xs text-muted mt-0.5">
                  {apps.length} app{apps.length !== 1 ? 's' : ''} · Serverless, zero-account sharing
                </p>
              </div>
              <button
                onClick={onClose}
                aria-label="Close share modal"
                className="p-1.5 rounded-lg text-ink/40 hover:text-ink hover:bg-overlay/10 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Tabs */}
            <div className="flex items-center gap-1.5 px-6 pt-4">
              {(
                [
                  { id: 'link', label: 'GetX Link', icon: Link2 },
                  { id: 'cli', label: 'Terminal Command', icon: Terminal },
                ] as const
              ).map(t => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => {
                      setTab(t.id);
                      setCopied(false);
                    }}
                    className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-xs font-medium transition-all ${
                      active
                        ? 'bg-ink text-canvas font-semibold'
                        : 'bg-overlay/[0.05] text-ink/60 hover:text-ink'
                    }`}
                  >
                    <Icon size={12} />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {/* Body */}
            <div className="p-6">
              {tab === 'link' && (
                <div>
                  <div className="p-3.5 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink/80 break-all max-h-32 overflow-y-auto select-all">
                    {shareLink}
                  </div>
                  <p className="text-xs text-ink/45 mt-3 leading-relaxed">
                    Opening this <code className="font-mono text-ink/70">getx://</code> link on any PC with GetX launches the instant install queue automatically.
                  </p>
                  <div className="mt-4 flex justify-end">
                    <button
                      onClick={() => handleCopy(shareLink)}
                      className="inline-flex items-center gap-1.5 h-9 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      {copied ? 'Copied' : 'Copy Link'}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'cli' && (
                <div>
                  <div className="flex items-center gap-1.5 mb-3">
                    <button
                      onClick={() => setCliMode('cmd')}
                      className={`h-7 px-3 rounded-full text-xs font-medium ${
                        cliMode === 'cmd'
                          ? 'bg-accent/20 text-accent border border-accent/30'
                          : 'bg-overlay/[0.05] text-ink/55 hover:text-ink'
                      }`}
                    >
                      CMD
                    </button>
                    <button
                      onClick={() => setCliMode('ps')}
                      className={`h-7 px-3 rounded-full text-xs font-medium ${
                        cliMode === 'ps'
                          ? 'bg-accent/20 text-accent border border-accent/30'
                          : 'bg-overlay/[0.05] text-ink/55 hover:text-ink'
                      }`}
                    >
                      PowerShell
                    </button>
                  </div>
                  <div className="p-3.5 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink/80 break-all max-h-36 overflow-y-auto select-all">
                    {cliCommand}
                  </div>
                  <p className="text-xs text-ink/45 mt-3 leading-relaxed">
                    Anyone on a fresh Windows PC without GetX can paste this command into {cliMode === 'cmd' ? 'Command Prompt' : 'PowerShell'} to install everything via WinGet.
                  </p>
                  <div className="mt-4 flex justify-end">
                    <button
                      onClick={() => handleCopy(cliCommand)}
                      className="inline-flex items-center gap-1.5 h-9 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
                    >
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      {copied ? 'Copied' : 'Copy Command'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
