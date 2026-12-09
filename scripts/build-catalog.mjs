#!/usr/bin/env node
/**
 * GetX catalog generator (Stage 3a).
 *
 * Reads scripts/seed.json (a list of winget IDs with optional overrides),
 * looks each app up in the public microsoft/winget-pkgs repository and
 * writes catalog.generated.json to the repository root. The bundled
 * src/data/catalog.json is never touched.
 *
 * Usage:
 *   node scripts/build-catalog.mjs
 *   GITHUB_TOKEN=ghp_xxx node scripts/build-catalog.mjs   (recommended)
 *
 * Requires Node 18+ (built-in fetch). No third-party dependencies.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const SEED_PATH = join(__dirname, 'seed.json');
const OUT_PATH = join(ROOT, 'catalog.generated.json');
const CURATED_PATH = join(ROOT, 'src', 'data', 'catalog.json');

// CLI: node scripts/build-catalog.mjs [--prev <path>]
// --prev: previous output file to continue downloadSnapshots from. Defaults
// to the existing output path when it exists; pass --prev none to disable.
const argv = process.argv.slice(2);
let PREV_PATH = null;
const prevIdx = argv.indexOf('--prev');
if (prevIdx !== -1) {
  const value = argv[prevIdx + 1];
  PREV_PATH = value && !value.startsWith('--') ? value : null;
  if (value === 'none') PREV_PATH = null;
} else if (existsSync(OUT_PATH)) {
  PREV_PATH = OUT_PATH;
}

const WINGET_REPO = 'microsoft/winget-pkgs';
const WINGET_BRANCH = 'master';
const RAW_BASE = `https://raw.githubusercontent.com/${WINGET_REPO}/${WINGET_BRANCH}/manifests`;
const API_BASE = `https://api.github.com/repos/${WINGET_REPO}/contents/manifests`;

const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const MAX_RELEASE_PAGES = 3; // 100 releases per page — plenty for counts.

function fail(message) {
  console.error(`\n[x] ${message}`);
  process.exit(1);
}

if (!existsSync(SEED_PATH)) {
  fail(`Seed file not found: ${SEED_PATH}`);
}

let GITHUB_HEADERS = { 'User-Agent': 'GetX-catalog-builder/0.1', Accept: 'application/vnd.github+json' };
if (GITHUB_TOKEN) {
  GITHUB_HEADERS.Authorization = `Bearer ${GITHUB_TOKEN}`;
}

/** Fetch error with a clear, user-facing message; the top-level handler
 *  prints it and exits non-zero (spec: fail clearly on network/rate-limit). */
class FetchFail extends Error {}

async function fetchText(url, { allow404 = false } = {}) {
  let res;
  try {
    res = await fetch(url, { headers: GITHUB_HEADERS });
  } catch (err) {
    throw new FetchFail(`Network error while fetching ${url}: ${err.message}`);
  }
  if (res.status === 404 && allow404) return null;
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') === '0') {
    throw new FetchFail(
      `GitHub API rate limit exceeded while fetching ${url}.\n` +
        '    Set the GITHUB_TOKEN environment variable (https://github.com/settings/tokens)\n' +
        '    to raise the limit from 60 to 5,000 requests per hour.'
    );
  }
  if (!res.ok) {
    throw new FetchFail(`HTTP ${res.status} ${res.statusText} while fetching ${url}`);
  }
  return res.text();
}

async function fetchJson(url) {
  const text = await fetchText(url);
  try {
    return JSON.parse(text);
  } catch {
    throw new FetchFail(`Got non-JSON response from ${url}`);
  }
}

/** Minimal YAML reading: top-level `Key: value` pairs. Block scalars and
 *  nested maps are ignored (we only need flat manifest fields). */
function yamlTopLevel(yaml) {
  const out = {};
  for (const line of yaml.split(/\r?\n/)) {
    if (/^\s|#/.test(line) || line.includes(': ') === false) continue;
    const m = line.match(/^([A-Za-z][A-Za-z0-9]+):\s*(.*)$/);
    if (m && m[2] !== '') out[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

/** First `- Key: value` list item block (used for the Installers: list). */
function firstInstaller(yaml) {
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex(l => /^Installers:\s*$/.test(l));
  if (start === -1) return {};
  const block = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^[A-Za-z]/.test(lines[i])) break; // next top-level key ends the list
    block.push(lines[i]);
    // Only the first installer entry: stop when a second "- " item begins.
    if (i > start + 1 && /^\s{2}-\s/.test(lines[i])) break;
  }
  const out = {};
  for (const line of block) {
    const m = line.match(/^\s*-?\s*([A-Za-z][A-Za-z0-9]+):\s*(.*)$/);
    if (m && m[2] !== '' && !(m[1] in out)) out[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

function yamlList(value, yaml) {
  if (value && value.startsWith('[')) {
    return value.replace(/^\[|\]$/g, '').split(',').map(s => s.trim()).filter(Boolean);
  }
  // Block list: "Tags:" followed by "- item" / "  - item" lines. The key has
  // no inline value in that case, so scan the raw YAML for it.
  if (!yaml) return [];
  const lines = yaml.split(/\r?\n/);
  const start = lines.findIndex(l => /^Tags:\s*$/.test(l));
  if (start === -1) return [];
  const tags = [];
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^\s*-\s+(.+)$/);
    if (!m) break;
    tags.push(m[1].trim());
  }
  return tags;
}

/** winget IDs sort like package versions: compare dot-separated numerics. */
function compareVersions(a, b) {
  const pa = String(a).split('.');
  const pb = String(b).split('.');
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = Number.parseInt(pa[i] ?? '', 10);
    const nb = Number.parseInt(pb[i] ?? '', 10);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    if (Number.isNaN(na) !== Number.isNaN(nb)) return Number.isNaN(na) ? -1 : 1;
    const sa = pa[i] ?? '';
    const sb = pb[i] ?? '';
    if (sa !== sb) return sa < sb ? -1 : 1;
  }
  return 0;
}

function manifestDirFor(wingetId) {
  const parts = wingetId.split('.');
  if (parts.length < 2) fail(`Invalid winget id "${wingetId}" (expected Publisher.App[.App])`);
  return [parts[0][0].toLowerCase(), ...parts].join('/');
}

/** Latest version directory of a package from the winget-pkgs contents API. */
async function latestVersionDir(wingetId) {
  const dir = manifestDirFor(wingetId);
  const entries = await fetchJson(`${API_BASE}/${dir}`);
  if (!Array.isArray(entries)) {
    fail(`Unexpected response listing ${dir} for ${wingetId} — is the winget id correct?`);
  }
  const versions = entries.filter(e => e.type === 'dir').map(e => e.name);
  if (versions.length === 0) {
    fail(`No version folders found for ${wingetId} under manifests/${dir}`);
  }
  versions.sort(compareVersions);
  return { version: versions[versions.length - 1], dir };
}

async function fetchManifests(wingetId, version, dir) {
  const base = `${RAW_BASE}/${dir}/${version}`;
  // winget-pkgs layout: <Id>.installer.yaml (installers), <Id>.yaml (default
  // manifest: name/publisher/short description) and <Id>.locale.en-US.yaml
  // (richer metadata). Older packages may miss the locale manifest.
  const installerYaml = await fetchText(`${base}/${wingetId}.installer.yaml`, { allow404: true });
  const defaultYaml = await fetchText(`${base}/${wingetId}.yaml`, { allow404: true });
  const localeYaml = await fetchText(`${base}/${wingetId}.locale.en-US.yaml`, { allow404: true });
  if (!installerYaml && !defaultYaml) {
    throw new FetchFail(`No usable manifest found for ${wingetId} ${version}`);
  }
  return { installerYaml, defaultYaml, localeYaml };
}

function githubRepoFromUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== 'github.com') return null;
    const [owner, repo] = parsed.pathname.replace(/^\//, '').split(/[/#?]/);
    if (!owner || !repo || repo.endsWith('.git')) return null;
    return { owner, repo: repo.replace(/\.git$/, '') };
  } catch {
    return null;
  }
}

async function githubStats(repo) {
  const api = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
  let latest = null;
  try {
    latest = await fetchJson(`${api}/releases/latest`);
  } catch {
    // Repos without releases are fine; counts just stay 0.
  }
  let downloadCount = 0;
  for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
    let releases;
    try {
      releases = await fetchJson(`${api}/releases?per_page=100&page=${page}`);
    } catch {
      break;
    }
    if (!Array.isArray(releases) || releases.length === 0) break;
    for (const rel of releases) {
      for (const asset of rel.assets ?? []) {
        downloadCount += asset.download_count ?? 0;
      }
    }
    if (releases.length < 100) break;
  }
  return {
    latestTagName: latest?.tag_name ?? null,
    publishedAt: latest?.published_at ?? null,
    downloadCount,
  };
}

function downloadLabel(count) {
  if (!count) return '';
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M installs`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(0)}K installs`;
  return `${count} installs`;
}

const MAX_SNAPSHOTS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Continues the download-count history from the previous output: today's
 * count is appended (or replaces today's entry), the list is capped at the
 * 30 most recent snapshots, and weeklyDelta is the growth versus the newest
 * snapshot that is at least ~5 days old (null without enough history).
 */
function updateHistory(prevEntry, count) {
  const today = new Date().toISOString().slice(0, 10);
  let snaps = Array.isArray(prevEntry?.downloadSnapshots)
    ? prevEntry.downloadSnapshots.filter(
        s => s && typeof s.date === 'string' && typeof s.count === 'number'
      )
    : [];
  const last = snaps[snaps.length - 1];
  if (last && last.date === today) {
    last.count = count;
  } else {
    snaps.push({ date: today, count });
  }
  snaps.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  if (snaps.length > MAX_SNAPSHOTS) snaps = snaps.slice(-MAX_SNAPSHOTS);

  // "About 7 days": the newest snapshot at least 5 days old, so a slightly
  // late weekly run still finds a base point.
  const minDate = new Date(Date.now() - 5 * DAY_MS).toISOString().slice(0, 10);
  let base = null;
  for (const s of snaps) {
    if (s.date <= minDate) base = s;
    else break;
  }
  return {
    downloadSnapshots: snaps,
    weeklyDelta: base ? count - base.count : null,
  };
}

// ---------------------------------------------------------------------------
async function main() {
  const seed = JSON.parse(readFileSync(SEED_PATH, 'utf-8'));
  const apps = seed.apps ?? [];
  if (!Array.isArray(apps) || apps.length === 0) {
    fail(`No apps in ${SEED_PATH} (expected { "apps": ["Publisher.App", ...] })`);
  }

  // Warn (not fail) when a seed id would be shadowed by a curated entry:
  // the app merges catalogs with curated-wins semantics.
  if (existsSync(CURATED_PATH)) {    const curated = JSON.parse(readFileSync(CURATED_PATH, 'utf-8'));
    const curatedWinget = new Set(curated.map(a => (a.wingetId ?? '').toLowerCase()));
    for (const entry of apps) {
      const id = typeof entry === 'string' ? entry : entry.wingetId;
      if (curatedWinget.has(id.toLowerCase())) {
        console.warn(`[!] ${id} also exists in the curated catalog — it will be ignored at runtime (curated wins).`);
      }
    }
  }

  const results = [];

  // Previous output: source for continuing downloadSnapshots (Stage 3b).
  const prevByWinget = new Map();
  if (PREV_PATH) {
    try {
      const prev = JSON.parse(readFileSync(PREV_PATH, 'utf-8'));
      if (Array.isArray(prev)) {
        for (const entry of prev) {
          if (entry && typeof entry.wingetId === 'string') {
            prevByWinget.set(entry.wingetId.toLowerCase(), entry);
          }
        }
      }
      console.log(`[i] Continuing download history from ${PREV_PATH}`);
    } catch (err) {
      console.warn(`[!] Could not read --prev file ${PREV_PATH}: ${err.message} (starting fresh history)`);
    }
  }
  for (const entry of apps) {
    const override = typeof entry === 'string' ? {} : entry;
    const wingetId = typeof entry === 'string' ? entry : entry.wingetId;
    if (!wingetId) fail(`Seed entry without wingetId: ${JSON.stringify(entry)}`);

    console.log(`→ ${wingetId}`);
    let version, dir, installerYaml, defaultYaml, localeYaml;
    try {
      ({ version, dir } = await latestVersionDir(wingetId));
      ({ installerYaml, defaultYaml, localeYaml } = await fetchManifests(wingetId, version, dir));
    } catch (err) {
      fail(
        err instanceof FetchFail
          ? err.message
          : `Could not read manifests for ${wingetId}: ${err.message ?? err} (check the winget id in scripts/seed.json)`
      );
    }

    const inst = installerYaml ? yamlTopLevel(installerYaml) : {};
    const def = defaultYaml ? yamlTopLevel(defaultYaml) : {};
    const locale = localeYaml ? yamlTopLevel(localeYaml) : {};
    const first = firstInstaller(installerYaml ?? '');

    const name =
      locale.Name ?? locale.PackageName ?? def.Name ?? def.PackageName ??
      inst.PackageName ?? wingetId.split('.').slice(1).join('.');
    const publisher = locale.Publisher ?? def.Publisher ?? inst.Publisher ?? wingetId.split('.')[0];
    const shortDescription = locale.ShortDescription ?? def.ShortDescription;
    const description = locale.Description ?? shortDescription ?? '';
    const homepage = locale.PackageUrl ?? def.PackageUrl ?? '';
    const license = locale.License ?? def.License ?? '';
    const tagList = locale.Tags ?? def.Tags;
    const tags = yamlList(tagList, localeYaml ?? defaultYaml ?? '');

    let latestVersion = inst.PackageVersion ?? def.PackageVersion ?? version;
    let updatedAt = new Date().toISOString().slice(0, 10);
    let downloadCount = 0;

    const repo = githubRepoFromUrl(homepage);
    if (repo) {
      const stats = await githubStats(repo);
      downloadCount = stats.downloadCount;
      if (stats.publishedAt) updatedAt = stats.publishedAt;
      if (stats.latestTagName) {
        const tag = stats.latestTagName.replace(/^v/i, '');
        if (tag && compareVersions(tag, latestVersion) > 0) latestVersion = tag;
      }
      console.log(`   GitHub ${repo.owner}/${repo.repo}: ${downloadCount} downloads, latest ${stats.latestTagName ?? 'n/a'}`);
    }

    // Download history only exists for apps with GitHub release downloads.
    let downloadSnapshots;
    let weeklyDelta;
    if (downloadCount > 0) {
      const history = updateHistory(prevByWinget.get(wingetId.toLowerCase()), downloadCount);
      downloadSnapshots = history.downloadSnapshots;
      weeklyDelta = history.weeklyDelta;
    }

    results.push({
      id: wingetId,
      name,
      publisher,
      category: override.category ?? 'Other',
      tagline: override.tagline ?? shortDescription ?? (description ? description.slice(0, 90) : name),
      description,
      homepage: homepage || undefined,
      license: license || undefined,
      tags: tags.length > 0 ? tags : undefined,
      version: latestVersion,
      latestVersion,
      updatedAt,
      downloadCount,
      downloadLabel: downloadLabel(downloadCount),
      downloadSnapshots,
      weeklyDelta,
      sha256: first.InstallerSha256 ?? '',
      installerType: first.InstallerType ?? undefined,
      installMethod: 'winget',
      wingetId,
      launchExe: '',
      accentColor: override.accentColor,
      simpleIconSlug: override.simpleIconSlug ?? undefined,
      source: 'generated',
    });
  }

  // Stable output: sorted by wingetId, no undefined keys.
  results.sort((a, b) => a.wingetId.localeCompare(b.wingetId));
  const clean = results.map(app =>
    JSON.parse(JSON.stringify(app, (_k, v) => (v === undefined ? undefined : v)))
  );
  writeFileSync(OUT_PATH, JSON.stringify(clean, null, 2) + '\n', 'utf-8');
  console.log(`\n[ok] Wrote ${clean.length} apps to ${OUT_PATH}`);
  console.log('     Publish this file (GitHub repo / raw URL or GitHub Action) and');
  console.log('     set its URL in GetX → Settings → Catalog.');
}

main().catch(err => fail(err?.message ?? String(err)));
