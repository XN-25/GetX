export interface ShareAppRef {
  /** WinGet ID (or catalog ID for portable-only apps) */
  id: string;
  name: string;
  /** Optional curated catalog ID if known */
  catalogId?: string;
}

export interface SharedPackPayload {
  version: 1;
  name: string;
  createdAt: string;
  apps: ShareAppRef[];
}

export interface CustomPack {
  id: string;
  name: string;
  createdAt: string;
  apps: ShareAppRef[];
}

const SAFE_WINGET_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const WINDOWS_PACKAGE_FAMILY_ID = /^[A-Za-z0-9.-]+_[A-Za-z0-9]{13}$/i;

export function isValidWingetId(id: string): boolean {
  return SAFE_WINGET_ID.test(id) && !WINDOWS_PACKAGE_FAMILY_ID.test(id);
}

export function isShareableInstalledApp(app: { id: string; source: string }): boolean {
  const source = app.source.toLowerCase();
  const id = app.id;
  return (
    (source === 'winget' || source === 'msstore' || source === 'getx portable') &&
    !id.toLowerCase().startsWith('local:') &&
    !id.toUpperCase().startsWith('MSIX\\') &&
    !id.toUpperCase().startsWith('ARP\\') &&
    isValidWingetId(id)
  );
}

export function isTransferableInstalledApp(app: { id: string; source: string }): boolean {
  const source = app.source.toLowerCase();
  return (
    (source === 'winget' || source === 'msstore') &&
    isShareableInstalledApp(app)
  );
}

function validateWingetId(id: string): string {
  if (!isValidWingetId(id)) {
    throw new Error(`Invalid package ID: ${id}`);
  }
  return id;
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(b64url: string): string {
  const clean = b64url.trim().replace(/\/+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (clean.length % 4)) % 4;
  const padded = clean + '='.repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function buildPackPayload(name: string, apps: ShareAppRef[]): SharedPackPayload {
  return {
    version: 1,
    name: name.trim() || 'GetX Pack',
    createdAt: new Date().toISOString(),
    apps: apps.map(a => ({
      id: a.id,
      name: a.name,
      ...(a.catalogId ? { catalogId: a.catalogId } : {}),
    })),
  };
}

export function encodePackLink(name: string, apps: ShareAppRef[]): string {
  const payload = buildPackPayload(name, apps);
  return `getx://pack?d=${toBase64Url(JSON.stringify(payload))}`;
}

export function encodeSingleAppLink(id: string, name: string): string {
  const params = new URLSearchParams({ id, name });
  return `getx://install?${params.toString()}`;
}

export function decodeShareInput(raw: string): SharedPackPayload {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Paste a getx:// link or .getx.json content.');
  }

  // 1. Raw JSON manifest (.getx.json)
  if (trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as Partial<SharedPackPayload>;
    return validatePayload(parsed);
  }

  // 2. getx:// URL (supports getx://pack?d=..., getx:///pack?d=..., and trailing '/' added by Windows)
  if (!trimmed.toLowerCase().startsWith('getx://')) {
    throw new Error('Unsupported format. Expected a getx:// link or .getx.json manifest.');
  }

  const withoutScheme = trimmed.replace(/^getx:\/+/i, '');
  const qIdx = withoutScheme.indexOf('?');
  const rawRoute = qIdx >= 0 ? withoutScheme.slice(0, qIdx) : withoutScheme;
  const rawQuery = qIdx >= 0 ? withoutScheme.slice(qIdx + 1) : '';
  const action = rawRoute.replace(/^\/+|\/+$/g, '').toLowerCase();
  const params = new URLSearchParams(rawQuery.replace(/\/+$/, ''));

  if (action === 'install') {
    const id = params.get('id')?.trim().replace(/\/+$/, '');
    const name = params.get('name')?.trim().replace(/\/+$/, '') || id;
    if (!id) {
      throw new Error('Missing package id in getx://install link.');
    }
    validateWingetId(id);
    return {
      version: 1,
      name: name ?? id,
      createdAt: new Date().toISOString(),
      apps: [{ id, name: name ?? id }],
    };
  }

  if (action === 'pack') {
    const data = params.get('d')?.trim().replace(/\/+$/, '');
    if (!data) {
      throw new Error('Missing pack payload in getx://pack link.');
    }
    const json = fromBase64Url(data);
    const parsed = JSON.parse(json) as Partial<SharedPackPayload>;
    return validatePayload(parsed);
  }

  throw new Error(`Unknown getx:// action: ${action || '(empty)'}`);
}

function validatePayload(parsed: Partial<SharedPackPayload>): SharedPackPayload {
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.apps)) {
    throw new Error('Invalid GetX pack manifest.');
  }
  const apps = parsed.apps
    .filter(a => a && typeof a.id === 'string' && a.id.trim().length > 0)
    .map(a => ({
      id: validateWingetId(a.id.trim()),
      name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : a.id.trim(),
      ...(typeof a.catalogId === 'string' && a.catalogId ? { catalogId: a.catalogId } : {}),
    }));

  if (apps.length === 0) {
    throw new Error('This GetX pack contains no valid apps.');
  }

  return {
    version: 1,
    name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Shared GetX Pack',
    createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : new Date().toISOString(),
    apps,
  };
}

export function generateCmdCommand(apps: ShareAppRef[]): string {
  if (apps.length === 0) return '';
  return apps
    .map(
      a => {
        const id = validateWingetId(a.id);
        return `winget install --id "${id}" -e --accept-source-agreements --accept-package-agreements`;
      }
    )
    .join(' && ');
}

export function generatePowerShellCommand(apps: ShareAppRef[]): string {
  if (apps.length === 0) return '';
  const quoted = apps.map(a => `'${validateWingetId(a.id).replace(/'/g, "''")}'`).join(', ');
  return `$apps = @(${quoted}); foreach ($id in $apps) { winget install --id $id -e --silent --accept-source-agreements --accept-package-agreements }`;
}
