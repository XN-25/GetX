import { memo } from 'react';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import type { CatalogApp } from '../types/catalog';
import AppIcon from './AppIcon';
import GetButton from './GetButton';

interface AppCardProps {
  app: CatalogApp;
  variant?: 'grid' | 'row';
  showStorePill?: boolean;
  rank?: number;
  onSelect?: (app: CatalogApp) => void;
}

function AppCard({
  app,
  variant = 'grid',
  showStorePill = false,
  rank,
  onSelect,
}: AppCardProps) {
  if (variant === 'row') {
    return (
      <div
        onClick={() => onSelect?.(app)}
        className="
          flex flex-col justify-between px-4 py-4 rounded-[20px] cursor-pointer
          min-w-[330px] max-w-[360px] flex-shrink-0
          transition-colors duration-150
          hover:bg-overlay/[0.06]
          border border-overlay/[0.08]
        "
        style={{ background: 'var(--card-row)' }}
      >
        {/* Top row: Icon, untruncated title + single-line subtitle, and Get button */}
        <div className="flex items-center gap-3.5">
          <AppIcon
            appId={app.id}
            appName={app.name}
            simpleIconSlug={app.simpleIconSlug}
            accentColor={app.accentColor}
            initial={app.iconInitial}
            wingetId={app.wingetId}
            launchExe={app.launchExe}
            homepage={app.homepage}
            size={44}
          />
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold text-ink leading-snug">
              {app.name}
            </div>
            <div className="text-xs text-muted mt-0.5 truncate">
              {app.tagline}
            </div>
          </div>
          <div onClick={e => e.stopPropagation()} className="flex-shrink-0">
            <GetButton appId={app.id} size="sm" />
          </div>
        </div>

        {/* Second row: single-line status pill */}
        {showStorePill && !app.isWingetResult && app.storeVersionsBehind > 0 && (
          <div className="mt-3 pt-2.5 border-t border-overlay/[0.06] flex items-center">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-0.5 rounded-full bg-warning/10 border border-warning/20 text-warning text-[11px] font-medium">
              <ArrowUpRight size={11} strokeWidth={2.2} />
              {app.storeVersionsBehind}{' '}
              {app.storeVersionsBehind === 1 ? 'version' : 'versions'} ahead of Store
            </span>
          </div>
        )}
      </div>
    );
  }

  // Grid variant
  return (
    <div
      onClick={() => onSelect?.(app)}
      className="
        cv-row flex items-center gap-3.5 px-4 py-3.5 rounded-[20px] cursor-pointer
        transition-colors duration-150
        hover:bg-overlay/[0.04]
        border border-overlay/[0.07]
      "
      style={{ background: 'var(--card-ghost)' }}
    >
      {/* Rank */}
      {rank != null && (
        <span className="text-lg font-bold text-ink/10 w-5 text-center flex-shrink-0 select-none">
          {rank}
        </span>
      )}

      <AppIcon
        appId={app.id}
        appName={app.name}
        simpleIconSlug={app.simpleIconSlug}
        accentColor={app.accentColor}
        initial={app.iconInitial}
        wingetId={app.wingetId}
        launchExe={app.launchExe}
        homepage={app.homepage}
        size={44}
      />

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-ink truncate">{app.name}</span>
          {app.safetyStatus === 'Verified Safe' && (
            <span className="inline-flex items-center gap-1 whitespace-nowrap px-1.5 py-0.5 rounded-full bg-success/10 text-success text-[9px] font-bold flex-shrink-0">
              <ShieldCheck size={10} strokeWidth={2.2} />
              Verified
            </span>
          )}
        </div>
        <div className="text-xs text-muted mt-0.5 truncate">{app.tagline}</div>
        <div className="text-[11px] text-ink/35 mt-1">{app.downloadLabel}</div>
      </div>

      <div onClick={e => e.stopPropagation()}>
        <GetButton appId={app.id} size="sm" />
      </div>
    </div>
  );
}

export default memo(AppCard);
