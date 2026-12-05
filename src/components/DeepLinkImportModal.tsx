import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Download, FileUp, Link2, X } from 'lucide-react';
import catalogData from '../data/catalog.json';
import { useInstallStore } from '../store/installStore';
import type { CatalogApp } from '../types/catalog';
import { decodeShareInput, type SharedPackPayload } from '../utils/shareCodec';

const catalog = catalogData as CatalogApp[];

interface DeepLinkImportModalProps {
  isOpen: boolean;
  initialPayload: SharedPackPayload | null;
  onClose: () => void;
}

export default function DeepLinkImportModal({
  isOpen,
  initialPayload,
  onClose,
}: DeepLinkImportModalProps) {
  const installedApps = useInstallStore(s => s.installedApps);
  const phases = useInstallStore(s => s.phases);
  const startInstall = useInstallStore(s => s.startInstall);
  const startWingetInstall = useInstallStore(s => s.startWingetInstall);

  const [payload, setPayload] = useState<SharedPackPayload | null>(initialPayload);
  const [rawInput, setRawInput] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setPayload(initialPayload);
    setRawInput('');
    setError(null);
  }, [initialPayload, isOpen]);

  const resolvedApps = useMemo(() => {
    if (!payload) return [];
    return payload.apps.map(ref => {
      const cat = catalog.find(
        c =>
          c.id === ref.catalogId ||
          c.id === ref.id ||
          c.wingetId?.toLowerCase() === ref.id.toLowerCase()
      );
      const installKey = cat ? cat.id : ref.id;
      const isInstalled =
        Boolean(installedApps[installKey]) ||
        Boolean(installedApps[ref.id]) ||
        phases[installKey] === 'done' ||
        Object.values(installedApps).some(
          inst => inst.id.toLowerCase() === ref.id.toLowerCase()
        );

      return {
        ref,
        catalogApp: cat ?? null,
        installKey,
        isInstalled,
      };
    });
  }, [payload, installedApps, phases]);

  const missingApps = resolvedApps.filter(a => !a.isInstalled);

  function handleParseInput(text: string) {
    try {
      const decoded = decodeShareInput(text);
      setPayload(decoded);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setRawInput(reader.result);
        handleParseInput(reader.result);
      }
    };
    reader.readAsText(file);
  }

  function handleInstallMissing() {
    for (const item of missingApps) {
      if (item.catalogApp) {
        startInstall(item.catalogApp.id);
      } else {
        startWingetInstall(item.ref.id, item.ref.name);
      }
    }
    onClose();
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
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center flex-shrink-0">
                  <Link2 size={16} className="text-accent" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-ink truncate">
                    {payload ? payload.name : 'Import GetX Link or Manifest'}
                  </h2>
                  <p className="text-xs text-muted">
                    {payload
                      ? `${payload.apps.length} app${payload.apps.length !== 1 ? 's' : ''} in shared bundle`
                      : 'Paste a getx:// link or load a .getx.json file'}
                  </p>
                </div>
              </div>
              <button
                onClick={onClose}
                aria-label="Close import modal"
                className="p-1.5 rounded-lg text-ink/40 hover:text-ink hover:bg-overlay/10 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {!payload ? (
              <div className="p-6 flex flex-col gap-4">
                <textarea
                  rows={4}
                  value={rawInput}
                  onChange={e => setRawInput(e.target.value)}
                  placeholder="getx://pack?d=... or getx://install?id=... or paste .getx.json"
                  className="w-full p-3.5 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink placeholder:text-ink/25 focus:outline-none focus:border-accent resize-none"
                />

                {error && (
                  <p className="text-xs text-dangerAccent bg-dangerAccent/10 border border-dangerAccent/20 rounded-xl px-3 py-2">
                    {error}
                  </p>
                )}

                <div className="flex items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-medium bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] cursor-pointer transition-colors">
                    <FileUp size={13} />
                    Load .getx.json
                    <input
                      type="file"
                      accept=".json,.getx.json"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => handleParseInput(rawInput)}
                    disabled={!rawInput.trim()}
                    className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 disabled:opacity-40 transition-all"
                  >
                    Preview Import
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-2">
                  {resolvedApps.map(item => (
                    <div
                      key={item.ref.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-inset border border-overlay/[0.06]"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink truncate">
                          {item.catalogApp?.name ?? item.ref.name}
                        </div>
                        <div className="text-[11px] font-mono text-ink/40 truncate">
                          {item.ref.id}
                        </div>
                      </div>

                      {item.isInstalled ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-success/15 text-success border border-success/25 flex-shrink-0">
                          <Check size={11} strokeWidth={2.2} />
                          Already Installed
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-overlay/[0.06] text-ink/60 flex-shrink-0">
                          Ready to Install
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                <div className="px-6 py-4 border-t border-overlay/[0.08] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (initialPayload) {
                        onClose();
                      } else {
                        setPayload(null);
                      }
                    }}
                    className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink"
                  >
                    {initialPayload ? 'Cancel' : 'Back'}
                  </button>

                  {missingApps.length > 0 ? (
                    <button
                      type="button"
                      onClick={handleInstallMissing}
                      className="inline-flex items-center gap-1.5 h-8 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 active:scale-95 transition-all"
                    >
                      <Download size={13} />
                      Install Missing ({missingApps.length})
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 h-8 px-4 rounded-full text-xs font-semibold bg-success/15 text-success border border-success/25">
                      <Check size={13} />
                      All Apps Already Installed
                    </span>
                  )}
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
