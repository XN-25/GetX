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
  const getEntry = (key: string) => {
    if (!Object.prototype.hasOwnProperty.call(ICON_MAP, key)) return null;
    const entry: unknown = ICON_MAP[key];
    if (!entry || typeof entry !== 'object') return null;
    const candidate = entry as { icon?: unknown; hexOverride?: unknown };
    if (!candidate.icon || typeof candidate.icon !== 'object') return null;
    const icon = candidate.icon as { hex?: unknown };
    if (typeof icon.hex !== 'string') return null;
    return {
      icon: candidate.icon as SimpleIcon,
      hex: typeof candidate.hexOverride === 'string' ? candidate.hexOverride : icon.hex,
    };
  };

  if (slug) {
    const entry = getEntry(slug);
    if (entry) return entry;
  }

  const haystacks = [wingetId?.toLowerCase() ?? '', appName?.toLowerCase() ?? ''];
  for (const [kw, mappedSlug] of KEYWORD_TO_SLUG) {
    if (haystacks.some(h => h.includes(kw))) {
      const entry = getEntry(mappedSlug);
      if (entry) {
        return entry;
      }
    }
  }
  return null;
}

function renderCustomBrandSvg(appId: string, dim: number): { bg: string; svg: ReactNode } | null {
  switch (appId) {
    case 'powertoys':
      // Modern PowerToys mark (microsoft/PowerToys app icon): beige plate,
      // dark gray rounded square, four-segment color strip and three small
      // beige squares below — not the generic four-square Microsoft logo.
      return {
        bg: '#E8DCC2',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <rect x="3" y="3" width="18" height="18" rx="2.4" fill="#5E5E5E" />
            <rect x="4.9" y="4.9" width="3.56" height="9.2" rx="0.7" fill="#E85D1D" />
            <rect x="8.46" y="4.9" width="3.56" height="9.2" rx="0.7" fill="#FDE300" />
            <rect x="12.02" y="4.9" width="3.56" height="9.2" rx="0.7" fill="#5CC930" />
            <rect x="15.58" y="4.9" width="3.56" height="9.2" rx="0.7" fill="#199BE2" />
            <rect x="4.9" y="15.8" width="3.4" height="3.4" rx="0.7" fill="#E8DCC2" />
            <rect x="10.3" y="15.8" width="3.4" height="3.4" rx="0.7" fill="#E8DCC2" />
            <rect x="15.7" y="15.8" width="3.4" height="3.4" rx="0.7" fill="#E8DCC2" />
          </svg>
        ),
      };
    case 'localsend':
      // LocalSend mark: solid center dot inside a dashed ring. Official
      // brand color is teal #008080 (localsend/localsend logo assets).
      return {
        bg: '#008080',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="4.4" fill="#fff" />
            <circle
              cx="12"
              cy="12"
              r="8.9"
              stroke="#fff"
              strokeWidth="2.2"
              strokeDasharray="4.6 2.4"
              strokeLinecap="round"
            />
          </svg>
        ),
      };
    case 'everything':
      // voidtools Everything: orange magnifier, lens top-right, handle to
      // the bottom-left (mirrors the official Everything.ico).
      return {
        bg: '#2D2B55',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <circle cx="13" cy="10" r="6" stroke="#F28C1B" strokeWidth="2.4" />
            <path
              d="M10.4 13.6L4.6 19.4"
              stroke="#F28C1B"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </svg>
        ),
      };
    case 'handbrake':
      // HandBrake's mascot icon: a pineapple and a cocktail glass
      // (handbrake.fr favicon), simplified for small sizes.
      return {
        bg: '#26262C',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <defs>
              <clipPath id="hb-pine">
                <ellipse cx="17" cy="15" rx="4" ry="5.4" />
              </clipPath>
            </defs>
            {/* cocktail */}
            <path d="M2.2 7h9.2l-4.6 5.4z" fill="#D8362A" />
            <path
              d="M2.2 7h9.2M6.8 12.4v4.4M4.6 18h4.4"
              stroke="#E8E6E0"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
            <circle cx="12.8" cy="6" r="1.7" fill="#59B34C" />
            {/* pineapple: lattice clipped to the fruit body */}
            <ellipse cx="17" cy="15" rx="4" ry="5.4" fill="#E8A33D" />
            <g clipPath="url(#hb-pine)" stroke="#B4761F" strokeWidth="0.75">
              <path d="M12.2 8.6l9.6 12.8M21.8 8.6l-9.6 12.8M17 9.2v12M12.7 15h8.6M13.8 11.4l6.4 8.6M20.2 11.4l-6.4 8.6" />
            </g>
            <path
              d="M17 9.6c-1.6-1.7-1.4-3.9 0-5.3 1.4 1.4 1.6 3.6 0 5.3z"
              fill="#4C9C3F"
            />
            <path
              d="M15.4 9.8c-2.1-1-2.9-2.9-2.4-4.7 1.9.4 3.1 2.3 2.4 4.7z"
              fill="#4C9C3F"
            />
            <path
              d="M18.6 9.8c2.1-1 2.9-2.9 2.4-4.7-1.9.4-3.1 2.3-2.4 4.7z"
              fill="#4C9C3F"
            />
          </svg>
        ),
      };
    case 'upscayl':
      // Upscayl mark: rounded square split into a checkerboard half and a
      // gradient half, with a dark circle holding two triangles
      // (upscayl/upscayl build/icon.png).
      return {
        bg: '#304059',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <defs>
              <linearGradient
                id="up-panel"
                x1="12"
                y1="2"
                x2="12"
                y2="22"
                gradientUnits="userSpaceOnUse"
              >
                <stop offset="0" stopColor="#87BDFF" />
                <stop offset="1" stopColor="#498EC8" />
              </linearGradient>
              <clipPath id="up-clip">
                <rect x="1.6" y="1.6" width="20.8" height="20.8" rx="5.2" />
              </clipPath>
            </defs>
            <g clipPath="url(#up-clip)">
              <rect x="1.6" y="1.6" width="20.8" height="20.8" fill="#87BDFF" />
              {[0, 1, 2, 3].map(col =>
                [0, 1, 2, 3, 4, 5, 6, 7].map(row =>
                  (col + row) % 2 === 0 ? (
                    <rect
                      key={`up-${col}-${row}`}
                      x={1.6 + col * 2.6}
                      y={1.6 + row * 2.6}
                      width="2.6"
                      height="2.6"
                      fill="#4791CE"
                    />
                  ) : null
                )
              )}
              <rect x="12.2" y="1.6" width="10.2" height="20.8" fill="url(#up-panel)" />
              <rect x="11.4" y="1.6" width="1.3" height="20.8" fill="#304059" />
            </g>
            <rect
              x="1.6"
              y="1.6"
              width="20.8"
              height="20.8"
              rx="5.2"
              stroke="#304059"
              strokeWidth="1.1"
            />
            <circle cx="12" cy="12" r="3" fill="#304059" />
            <path d="M11.6 10.6v2.8L9.8 12z" fill="#87BDFF" />
            <path d="M12.4 10.6v2.8L14.2 12z" fill="#87BDFF" />
          </svg>
        ),
      };
    case 'metrolist':
      // Metrolist mark: white angular music note on black
      // (MetrolistGroup/Metrolist launcher icon).
      return {
        bg: '#0A0A0A',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <path
              d="M11.3 13.9L12.4 4.6l5.9 5.6"
              stroke="#fff"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M6.1 13.9l2.6-2.6 2.6 2.6-2.6 2.6z"
              stroke="#fff"
              strokeWidth="2.1"
              strokeLinejoin="miter"
            />
          </svg>
        ),
      };
    case 'microsoft.visualstudiocode':
      // Authentic VS Code ribbon (the simple-icons path Microsoft retired
      // upstream) in the official blue, on white like the app-list icon.
      return {
        bg: '#FFFFFF',
        svg: (
          <svg width={dim} height={dim} viewBox="0 0 24 24" fill="none">
            <path
              d="M23.15 2.587L18.21.21a1.494 1.494 0 0 0-1.705.29l-9.46 8.63-4.12-3.128a.999.999 0 0 0-1.276.057L.327 7.261A1 1 0 0 0 .325 8.74L3.899 12 .325 15.26a1 1 0 0 0 .002 1.479L1.65 17.94a.999.999 0 0 0 1.276.057l4.12-3.128 9.46 8.63a1.492 1.492 0 0 0 1.704.29l4.942-2.377A1.5 1.5 0 0 0 24 20.06V3.939a1.5 1.5 0 0 0-.85-1.352zm-5.146 14.861L10.826 12l7.178-5.448v10.896z"
              fill="#007ACC"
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
