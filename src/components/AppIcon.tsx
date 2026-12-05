import { memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  si7zip,
  siAudacity,
  siBitwarden,
  siBrave,
  siClaude,
  siDiscord,
  siDocker,
  siFigma,
  siGit,
  siGooglechrome,
  siKeepassxc,
  siNotion,
  siObsstudio,
  siOllama,
  siOpenai,
  siPostman,
  siPython,
  siSharex,
  siSpotify,
  siSteam,
  siVlcmediaplayer,
  type SimpleIcon,
} from 'simple-icons';
import { useInstallStore } from '../store/installStore';

const ICON_MAP: Record<string, { icon: SimpleIcon; hexOverride?: string }> = {
  googlechrome: { icon: siGooglechrome },
  brave: { icon: siBrave },
  obsstudio: { icon: siObsstudio },
  sharex: { icon: siSharex },
  '7zip': { icon: si7zip },
  vlcmediaplayer: { icon: siVlcmediaplayer },
  bitwarden: { icon: siBitwarden },
  audacity: { icon: siAudacity },
  ollama: { icon: siOllama },
  keepassxc: { icon: siKeepassxc },
  claude: { icon: siClaude, hexOverride: 'D97757' },
  openai: { icon: siOpenai },
  discord: { icon: siDiscord },
  spotify: { icon: siSpotify },
  steam: { icon: siSteam },
  notion: { icon: siNotion },
  figma: { icon: siFigma },
  postman: { icon: siPostman },
  docker: { icon: siDocker },
  git: { icon: siGit },
  python: { icon: siPython },
};

const KEYWORD_TO_SLUG: Array<[string, string]> = [
  ['claude', 'claude'],
  ['anthropic', 'claude'],
  ['chatgpt', 'openai'],
  ['openai', 'openai'],
  ['discord', 'discord'],
  ['spotify', 'spotify'],
  ['steam', 'steam'],
  ['notion', 'notion'],
  ['figma', 'figma'],
  ['postman', 'postman'],
  ['docker', 'docker'],
  ['python', 'python'],
  ['git.git', 'git'],
  ['chrome', 'googlechrome'],
  ['brave', 'brave'],
  ['obs', 'obsstudio'],
  ['sharex', 'sharex'],
  ['7-zip', '7zip'],
  ['7zip', '7zip'],
  ['vlc', 'vlcmediaplayer'],
  ['bitwarden', 'bitwarden'],
  ['audacity', 'audacity'],
  ['ollama', 'ollama'],
  ['keepassxc', 'keepassxc'],
];

function matchSimpleIcon(
  slug: string | null,
  wingetId?: string | null,
  appName?: string | null
): { icon: SimpleIcon; hex: string } | null {
  if (slug && ICON_MAP[slug]) {
    const entry = ICON_MAP[slug];
    return { icon: entry.icon, hex: entry.hexOverride ?? entry.icon.hex };
  }

  const haystacks = [wingetId?.toLowerCase() ?? '', appName?.toLowerCase() ?? ''];
  for (const [kw, mappedSlug] of KEYWORD_TO_SLUG) {
    if (haystacks.some(h => h.includes(kw))) {
      const entry = ICON_MAP[mappedSlug];
      if (entry) {
        return { icon: entry.icon, hex: entry.hexOverride ?? entry.icon.hex };
      }
    }
  }
  return null;
}

function renderCustomBrandSvg(appId: string, dim: number): { bg: string; svg: ReactNode } | null {
  switch (appId) {
    case 'powertoys':
      return {
        bg: '#1A1C23',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <rect x="2.5" y="2.5" width="8.5" height="8.5" rx="2" fill="#00A4EF" />
            <rect x="13" y="2.5" width="8.5" height="8.5" rx="2" fill="#7FBA00" />
            <rect x="2.5" y="13" width="8.5" height="8.5" rx="2" fill="#FFB900" />
            <rect x="13" y="13" width="8.5" height="8.5" rx="2" fill="#F25022" />
          </svg>
        ),
      };
    case 'localsend':
      return {
        bg: '#0088A8',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="9" stroke="#fff" strokeWidth="1.75" strokeOpacity="0.35" />
            <circle cx="12" cy="12" r="5.5" stroke="#fff" strokeWidth="1.75" strokeOpacity="0.65" />
            <path d="M12 7.5v9M8.5 11L12 7.5 15.5 11" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ),
      };
    case 'everything':
      return {
        bg: '#2D2B55',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <circle cx="10.5" cy="10.5" r="6" fill="#FF9F0A" fillOpacity="0.22" stroke="#FF9F0A" strokeWidth="2.2" />
            <path d="M15.2 15.2L20 20" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
        ),
      };
    case 'handbrake':
      return {
        bg: '#B93829',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="8.5" stroke="#fff" strokeWidth="1.8" />
            <circle cx="12" cy="7.5" r="1.5" fill="#fff" />
            <circle cx="16.2" cy="10.8" r="1.5" fill="#fff" />
            <circle cx="14.5" cy="15.8" r="1.5" fill="#fff" />
            <circle cx="9.5" cy="15.8" r="1.5" fill="#fff" />
            <circle cx="7.8" cy="10.8" r="1.5" fill="#fff" />
            <circle cx="12" cy="12" r="1.4" fill="#FFD166" />
          </svg>
        ),
      };
    case 'upscayl':
      return {
        bg: '#5B21B6',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <path
              d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z"
              fill="#fff"
            />
            <circle cx="18.5" cy="5.5" r="1.4" fill="#DDD6FE" />
          </svg>
        ),
      };
    case 'metrolist':
      return {
        bg: '#D90429',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <path
              d="M9 17V7l9-2v10"
              stroke="#fff"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="6.5" cy="17.5" r="2.5" fill="#fff" />
            <circle cx="15.5" cy="15.5" r="2.5" fill="#fff" />
          </svg>
        ),
      };
    case 'microsoft.visualstudiocode':
      return {
        bg: '#007ACC',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <path
              d="M17.5 3.5L21 5.2v13.6l-3.5 1.7-9.2-8.5 9.2-8.5zM8.3 12L4.2 15.2 2.8 14l2.7-2-2.7-2 1.4-1.2L8.3 12z"
              fill="#fff"
            />
          </svg>
        ),
      };
    default:
      return null;
  }
}

function getHomepageFaviconUrl(homepage?: string | null): string | null {
  if (!homepage) return null;
  try {
    const url = new URL(homepage);
    if (!url.hostname) return null;
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=128`;
  } catch {
    return null;
  }
}

const nativeIconCache = new Map<string, string | null>();

interface AppIconProps {
  appId?: string;
  appName?: string;
  simpleIconSlug: string | null;
  accentColor: string;
  initial: string;
  wingetId?: string | null;
  launchExe?: string | null;
  homepage?: string | null;
  size?: number;
  className?: string;
}

function AppIcon({
  appId,
  appName,
  simpleIconSlug,
  accentColor,
  initial,
  wingetId,
  launchExe,
  homepage,
  size = 48,
  className = '',
}: AppIconProps) {
  const isInstalled = useInstallStore(s =>
    appId ? Boolean(s.installedApps[appId]) || s.phases[appId] === 'done' : false
  );

  const [nativeIcon, setNativeIcon] = useState<string | null>(() =>
    appId ? nativeIconCache.get(appId) ?? null : null
  );
  const [faviconFailed, setFaviconFailed] = useState(false);

  useEffect(() => {
    setFaviconFailed(false);
  }, [homepage]);

  useEffect(() => {
    if (!appId || !isInstalled) {
      setNativeIcon(null);
      return;
    }
    if (nativeIconCache.has(appId)) {
      setNativeIcon(nativeIconCache.get(appId) ?? null);
      return;
    }

    let cancelled = false;
    invoke<string | null>('get_installed_app_icon', {
      appId,
      wingetId: wingetId ?? null,
      launchExe: launchExe ?? null,
    })
      .then(uri => {
        nativeIconCache.set(appId, uri);
        if (!cancelled) setNativeIcon(uri);
      })
      .catch(() => {
        nativeIconCache.set(appId, null);
      });

    return () => {
      cancelled = true;
    };
  }, [appId, isInstalled, wingetId, launchExe]);

  const matchedIcon = useMemo(
    () => matchSimpleIcon(simpleIconSlug, wingetId, appName),
    [simpleIconSlug, wingetId, appName]
  );

  const customBrand = useMemo(() => {
    const dim = Math.round(size * 0.54);
    if (appId) {
      const direct = renderCustomBrandSvg(appId.toLowerCase(), dim);
      if (direct) return direct;
    }
    const lowerName = appName?.toLowerCase() ?? '';
    const lowerId = wingetId?.toLowerCase() ?? '';
    if (lowerId.includes('visualstudiocode') || lowerName.includes('visual studio code')) {
      return renderCustomBrandSvg('microsoft.visualstudiocode', dim);
    }
    return null;
  }, [appId, appName, wingetId, size]);

  const faviconUrl = useMemo(
    () => (!matchedIcon && !customBrand && !faviconFailed ? getHomepageFaviconUrl(homepage) : null),
    [matchedIcon, customBrand, faviconFailed, homepage]
  );

  const fgColor = useMemo(() => {
    if (!matchedIcon) return '#fff';
    const hex = matchedIcon.hex;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return luminance > 0.55 ? '#1a1a1a' : '#ffffff';
  }, [matchedIcon]);

  const matchedIconHtml = useMemo(() => {
    if (!matchedIcon) return '';
    return matchedIcon.icon.svg.replace(
      '<svg',
      `<svg fill="${fgColor}" width="${size * 0.52}" height="${size * 0.52}"`,
    );
  }, [matchedIcon, fgColor, size]);

  const bgColor = nativeIcon
    ? 'rgb(var(--surface-chip))'
    : matchedIcon
      ? `#${matchedIcon.hex}`
      : customBrand
        ? customBrand.bg
        : faviconUrl
          ? 'rgb(var(--surface-chip))'
          : accentColor;

  return (
    <div
      className={`flex items-center justify-center rounded-2xl overflow-hidden flex-shrink-0 ${
        nativeIcon || faviconUrl ? 'border border-overlay/[0.1]' : ''
      } ${className}`}
      style={{
        width: size,
        height: size,
        background: bgColor,
      }}
    >
      {nativeIcon ? (
        <img
          src={nativeIcon}
          alt={initial}
          className="object-contain"
          style={{ width: size * 0.68, height: size * 0.68 }}
        />
      ) : matchedIcon ? (
        <div
          style={{ color: fgColor, width: size * 0.52, height: size * 0.52 }}
          dangerouslySetInnerHTML={{
            __html: matchedIconHtml,
          }}
        />
      ) : customBrand ? (
        customBrand.svg
      ) : faviconUrl ? (
        <img
          src={faviconUrl}
          alt={initial}
          onLoad={e => {
            if (e.currentTarget.naturalWidth < 32) {
              setFaviconFailed(true);
            }
          }}
          onError={() => setFaviconFailed(true)}
          className="object-contain"
          style={{ width: size * 0.6, height: size * 0.6 }}
        />
      ) : (
        <span
          className="font-bold tracking-tight select-none"
          style={{
            fontSize: initial.length > 2 ? size * 0.26 : size * 0.32,
            color: 'rgb(var(--ink))',
            lineHeight: 1,
          }}
        >
          {initial}
        </span>
      )}
    </div>
  );
}

export default memo(AppIcon);
