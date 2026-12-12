import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Laptop, X } from 'lucide-react';
import { useInstallStore } from '../store/installStore';
import type { ShareAppRef } from '../utils/shareCodec';

interface PCCloneModalProps {
  isOpen: boolean;
  onClose: () => void;
  onShare: (title: string, apps: ShareAppRef[]) => void;
}

export default function PCCloneModal({ isOpen, onClose, onShare }: PCCloneModalProps) {
  const installedApps = useInstallStore(s => s.installedApps);

  const allApps = useMemo(
    () =>
      Object.values(installedApps)
        .filter(app => {
          const appId = app.appId.toLowerCase();
          const id = app.id.toLowerCase();
          return (
            !appId.startsWith('local:') &&
            !id.startsWith('local:') &&
            id !== 'local pc' &&
            app.name.toLowerCase() !== 'local pc'
          );
        })
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    [installedApps]
  );

  const [packName, setPackName] = useState('My PC Clone');
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (isOpen) {
      const initial: Record<string, boolean> = {};
      for (const app of allApps) {
        initial[app.appId] = true;
      }
      setSelected(initial);
    }
  }, [isOpen, allApps]);

  const selectedCount = allApps.filter(a => selected[a.appId]).length;

  function toggleAll(value: boolean) {
    const next: Record<string, boolean> = {};
    for (const app of allApps) {
      next[app.appId] = value;
    }
    setSelected(next);
  }

  function handleContinue() {
    const refs: ShareAppRef[] = allApps
      .filter(a => selected[a.appId])
      .map(a => ({
        id: a.id,
        name: a.name,
        ...(a.isCurated ? { catalogId: a.appId } : {}),
      }));
    if (refs.length === 0) return;
    onClose();
    onShare(packName.trim() || 'My PC Clone', refs);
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
            className="w-full max-w-lg rounded-[22px] bg-surface border border-overlay/[0.1] shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
          >
            <div className="flex items-center justify-between px-6 pt-5 pb-4 border-b border-overlay/[0.08]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center">
                  <Laptop size={16} className="text-accent" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-ink">Clone PC Apps</h2>
                  <p className="text-xs text-muted">
                    Select apps to include in your portable setup link &amp; script
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                aria-label="Close PC clone modal"
                className="p-1.5 rounded-lg text-ink/40 hover:text-ink hover:bg-overlay/10 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="px-6 pt-4 pb-3 border-b border-overlay/[0.06]">
              <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                Bundle Name
              </label>
              <input
                type="text"
                value={packName}
                onChange={e => setPackName(e.target.value)}
                className="w-full h-9 px-3.5 rounded-xl bg-inset border border-overlay/[0.08] text-xs text-ink focus:outline-none focus:border-accent"
              />
              <div className="flex items-center justify-between mt-3 text-xs">
                <span className="text-ink/50 font-mono">
                  {selectedCount} of {allApps.length} selected
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => toggleAll(true)}
                    className="text-accent hover:underline"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleAll(false)}
                    className="text-ink/45 hover:text-ink"
                  >
                    Clear
                  </button>
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-3 flex flex-col gap-1.5">
              {allApps.length === 0 ? (
                <p className="text-xs text-ink/45 py-8 text-center">
                  No installed desktop apps detected yet.
                </p>
              ) : (
                allApps.map(app => {
                  const checked = Boolean(selected[app.appId]);
                  return (
                    <button
                      key={app.appId}
                      type="button"
                      onClick={() =>
                        setSelected(s => ({ ...s, [app.appId]: !s[app.appId] }))
                      }
                      className={`flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left transition-colors ${
                        checked
                          ? 'bg-inset border-overlay/[0.1]'
                          : 'bg-transparent border-overlay/[0.04] opacity-55'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-md flex items-center justify-center border flex-shrink-0 ${
                          checked
                            ? 'bg-accent border-accent text-ink'
                            : 'border-overlay/25'
                        }`}
                      >
                        {checked && <Check size={11} strokeWidth={2.5} />}
                      </span>
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">
                          {app.name}
                        </div>
                        <div className="text-[11px] text-ink/40 font-mono truncate">
                          {app.id} · v{app.installedVersion}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-6 py-4 border-t border-overlay/[0.08] flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={selectedCount === 0}
                onClick={handleContinue}
                className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 disabled:opacity-40 transition-all"
              >
                Generate Clone Pack ({selectedCount})
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
