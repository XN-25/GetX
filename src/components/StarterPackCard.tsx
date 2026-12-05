import { Check } from 'lucide-react';
import type { StarterPack, CatalogApp } from '../types/catalog';
import AppIcon from './AppIcon';
import { useInstallStore } from '../store/installStore';
import { getPackInstallState } from '../utils/installState';

interface StarterPackCardProps {
  pack: StarterPack;
  apps: CatalogApp[];
}

export default function StarterPackCard({ pack, apps }: StarterPackCardProps) {
  const enqueuePack = useInstallStore(s => s.enqueuePack);
  const installedApps = useInstallStore(s => s.installedApps);
  const phases = useInstallStore(s => s.phases);

  const { allDone, anyActive } = getPackInstallState(pack.appIds, installedApps, phases);

  function handleInstallPack() {
    enqueuePack(pack.appIds);
  }

  const packApps = pack.appIds
    .map(id => apps.find(a => a.id === id))
    .filter(Boolean) as CatalogApp[];

  return (
    <div
      className="relative overflow-hidden flex flex-col justify-between rounded-[20px] p-5 flex-1 min-w-0 border border-overlay/[0.08] shadow-[inset_0_1px_0_0_var(--hairline-top)]"
      style={{
        background: 'var(--pack-card-gradient-sm)',
        minHeight: 196,
      }}
    >
      {/* Ultra-subtle directional ambient glow */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{ background: pack.ambientGlow }}
      />

      {/* Top: Kicker + Stacked app icons */}
      <div className="relative z-10 flex items-center justify-between gap-3 mb-4">
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-ink/40">
          {pack.kicker}
        </span>
        <div className="flex items-center">
          {packApps.slice(0, 4).map((app, i) => (
            <div
              key={app.id}
              style={{
                marginLeft: i === 0 ? 0 : -8,
                zIndex: 10 - i,
                position: 'relative',
              }}
            >
              <AppIcon
                appId={app.id}
                simpleIconSlug={app.simpleIconSlug}
                accentColor={app.accentColor}
                initial={app.iconInitial}
                size={28}
                className="ring-2 ring-chip"
              />
            </div>
          ))}
          {packApps.length > 4 && (
            <div
              className="w-7 h-7 rounded-xl bg-overlay/10 flex items-center justify-center text-[10px] text-ink/60 font-semibold flex-shrink-0 ring-2 ring-chip"
              style={{ marginLeft: -8, zIndex: 0 }}
            >
              +{packApps.length - 4}
            </div>
          )}
        </div>
      </div>

      {/* Title & subtitle */}
      <div className="relative z-10 flex-1">
        <h3 className="text-[17px] font-semibold tracking-tight text-ink leading-snug">
          {pack.title}
        </h3>
        <p className="text-xs text-ink/50 mt-1.5 leading-relaxed">
          {pack.subtitle}
        </p>
      </div>

      {/* Frosted-glass Install Pack pill */}
      <div className="relative z-10 mt-5">
        {allDone ? (
          <div className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-success/15 border border-success/25 text-success text-xs font-semibold">
            <Check size={12} strokeWidth={2.2} />
            All Installed
          </div>
        ) : anyActive ? (
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-overlay/[0.08] border border-overlay/[0.1] text-ink/70 text-xs font-semibold">
            <div className="w-3 h-3 border-2 border-overlay/30 border-t-ink rounded-full animate-spin-cw" />
            Installing…
          </div>
        ) : (
          <button
            onClick={handleInstallPack}
            className="
              px-4 py-1.5 rounded-full text-xs font-semibold
              bg-overlay/[0.08] text-ink
              border border-overlay/[0.12]
              hover:bg-overlay/[0.14] hover:border-overlay/[0.2]
              active:scale-95 transition duration-150
            "
          >
            Install Pack
          </button>
        )}
      </div>
    </div>
  );
}
