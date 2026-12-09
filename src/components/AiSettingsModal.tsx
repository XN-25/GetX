import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Eye, EyeOff, KeyRound, Sparkles, X, XCircle } from 'lucide-react';
import { useInstallStore } from '../store/installStore';
import type { AiConfig, AiProvider } from '../types/catalog';

const PROVIDERS: Array<{
  id: AiProvider;
  label: string;
  defaultModel: string;
  presets: string[];
  defaultBaseUrl?: string;
}> = [
  {
    id: 'gemini',
    label: 'Google Gemini',
    defaultModel: 'gemini-3.5-flash-lite',
    presets: ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    defaultModel: 'gpt-6.1-terra',
    presets: ['gpt-6.1-terra', 'gpt-6-luna'],
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    defaultModel: 'claude-sonnet-5-5',
    presets: ['claude-sonnet-5-5', 'claude-haiku-5-5'],
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    defaultModel: 'gemma4:31b',
    presets: ['gemma4:31b', 'qwen3:14b'],
    defaultBaseUrl: 'http://localhost:11434/v1',
  },
  {
    id: 'custom',
    label: 'Custom OpenAI-Compatible',
    defaultModel: 'gpt-4o-mini',
    presets: ['gpt-4o-mini'],
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
  },
];

export default function AiSettingsModal() {
  const aiSettingsOpen = useInstallStore(s => s.aiSettingsOpen);
  const setAiSettingsOpen = useInstallStore(s => s.setAiSettingsOpen);
  const storedConfig = useInstallStore(s => s.aiConfig);
  const aiConfigError = useInstallStore(s => s.aiConfigError);
  const saveAiConfig = useInstallStore(s => s.saveAiConfig);
  const pushToast = useInstallStore(s => s.pushToast);

  const [config, setConfig] = useState<AiConfig>({
    provider: 'gemini',
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    baseUrl: '',
    enableWebGrounding: false,
  });
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    if (aiSettingsOpen && storedConfig) {
      setConfig(storedConfig);
      setTestResult(null);
    }
  }, [aiSettingsOpen, storedConfig]);

  const activeProviderMeta =
    PROVIDERS.find(p => p.id === config.provider) ?? PROVIDERS[0];

  function handleProviderChange(provider: AiProvider) {
    const meta = PROVIDERS.find(p => p.id === provider) ?? PROVIDERS[0];
    setConfig(prev => ({
      ...prev,
      provider,
      model: meta.defaultModel,
      baseUrl: meta.defaultBaseUrl ?? prev.baseUrl,
    }));
    setTestResult(null);
  }

  async function handleTest() {
    setTesting(true);
    setTestResult(null);
    try {
      const msg = await invoke<string>('test_ai_connection', { config });
      setTestResult({ ok: true, msg });
    } catch (err) {
      setTestResult({ ok: false, msg: typeof err === 'string' ? err : String(err) });
    } finally {
      setTesting(false);
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      await saveAiConfig(config);
      pushToast({ message: `Saved AI provider (${activeProviderMeta.label})`, type: 'info' });
      setAiSettingsOpen(false);
    } catch (err) {
      pushToast({ message: `Failed to save AI settings: ${String(err)}`, type: 'error' });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AnimatePresence>
      {aiSettingsOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={() => setAiSettingsOpen(false)}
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
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-accent/15 border border-accent/25 flex items-center justify-center">
                  <Sparkles size={15} className="text-accent" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-ink">BYOK AI Settings</h2>
                  <p className="text-xs text-muted">
                    Keys are stored locally in AppData and sent only on-demand
                  </p>
                </div>
              </div>
              <button
                onClick={() => setAiSettingsOpen(false)}
                aria-label="Close AI settings"
                className="p-1.5 rounded-lg text-ink/40 hover:text-ink hover:bg-overlay/10 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-6 flex flex-col gap-4">
              {aiConfigError && (
                <div className="px-3.5 py-2.5 rounded-xl text-xs bg-warning/10 border border-warning/30 text-warning">
                  {aiConfigError}
                </div>
              )}

              {/* Provider selector */}
              <div>
                <label className="block text-[11px] font-medium text-ink/50 mb-2">
                  Provider
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {PROVIDERS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleProviderChange(p.id)}
                      className={`h-7 px-3 rounded-full text-xs font-medium transition-all ${
                        config.provider === p.id
                          ? 'bg-ink text-canvas font-semibold'
                          : 'bg-overlay/[0.05] text-ink/60 hover:text-ink'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* API Key (hidden/optional for Ollama) */}
              {config.provider !== 'ollama' && (
                <div>
                  <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                    API Key
                  </label>
                  <div className="relative">
                    <KeyRound
                      size={13}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/30 pointer-events-none"
                    />
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={config.apiKey}
                      onChange={e => setConfig(prev => ({ ...prev, apiKey: e.target.value }))}
                      placeholder={`Enter your ${activeProviderMeta.label} API key`}
                      className="w-full h-9 pl-8 pr-9 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink placeholder:text-ink/25 focus:outline-none focus:border-accent"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey(s => !s)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink/35 hover:text-ink/70"
                      aria-label={showKey ? 'Hide key' : 'Show key'}
                    >
                      {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
              )}

              {/* Model ID + Presets */}
              <div>
                <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                  Model ID
                </label>
                <input
                  type="text"
                  value={config.model}
                  onChange={e => setConfig(prev => ({ ...prev, model: e.target.value }))}
                  className="w-full h-9 px-3.5 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink focus:outline-none focus:border-accent"
                />
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {activeProviderMeta.presets.map(preset => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setConfig(prev => ({ ...prev, model: preset }))}
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono transition-colors ${
                        config.model === preset
                          ? 'bg-accent/20 text-accent border border-accent/30'
                          : 'bg-overlay/[0.04] text-ink/50 hover:text-ink'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Base URL for Ollama / Custom */}
              {(config.provider === 'ollama' || config.provider === 'custom') && (
                <div>
                  <label className="block text-[11px] font-medium text-ink/50 mb-1.5">
                    Base URL
                  </label>
                  <input
                    type="text"
                    value={config.baseUrl}
                    onChange={e => setConfig(prev => ({ ...prev, baseUrl: e.target.value }))}
                    placeholder={activeProviderMeta.defaultBaseUrl}
                    className="w-full h-9 px-3.5 rounded-xl bg-inset border border-overlay/[0.08] font-mono text-xs text-ink placeholder:text-ink/25 focus:outline-none focus:border-accent"
                  />
                </div>
              )}

              {/* Gemini Web Search Grounding */}
              {config.provider === 'gemini' && (
                <div className="px-3.5 py-2.5 rounded-xl bg-inset border border-overlay/[0.06]">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-medium text-ink">Web Search Grounding</div>
                      <p className="text-[11px] text-ink/40">
                        Attach Google Search grounding for up-to-date app comparisons
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setConfig(prev => ({
                          ...prev,
                          enableWebGrounding: !prev.enableWebGrounding,
                        }))
                      }
                      className={`h-7 px-3 rounded-full text-xs font-semibold transition-all flex-shrink-0 ${
                        config.enableWebGrounding
                          ? 'bg-success/15 text-success border border-success/30'
                          : 'bg-overlay/[0.06] text-ink/55 border border-overlay/[0.08]'
                      }`}
                    >
                      {config.enableWebGrounding ? 'On' : 'Off'}
                    </button>
                  </div>
                  <p className="text-[11px] text-ink/40 mt-2 pt-2 border-t border-overlay/[0.05]">
                    Keep off on the Google AI free tier (Google Search grounding requires a billed tier on Gemini 3+ models).
                  </p>
                </div>
              )}

              {testResult && (
                <div
                  className={`flex items-start gap-2 px-3.5 py-2.5 rounded-xl text-xs border ${
                    testResult.ok
                      ? 'bg-success/10 border-success/25 text-success'
                      : 'bg-dangerAccent/10 border-dangerAccent/25 text-dangerAccent'
                  }`}
                >
                  {testResult.ok ? (
                    <CheckCircle2 size={14} className="mt-0.5 flex-shrink-0" />
                  ) : (
                    <XCircle size={14} className="mt-0.5 flex-shrink-0" />
                  )}
                  <span className="break-words">{testResult.msg}</span>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-overlay/[0.08] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => void handleTest()}
                disabled={testing}
                className="h-8 px-4 rounded-full text-xs font-semibold bg-overlay/[0.06] text-ink/80 border border-overlay/[0.1] hover:bg-overlay/[0.12] disabled:opacity-50 transition-all"
              >
                {testing ? 'Testing…' : 'Test Connection'}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAiSettingsOpen(false)}
                  className="h-8 px-4 rounded-full text-xs text-ink/60 hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="h-8 px-5 rounded-full text-xs font-semibold bg-accent text-ink hover:bg-blue-500 disabled:opacity-50 transition-all"
                >
                  {saving ? 'Saving…' : 'Save Settings'}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
