# Catalog generator

`build-catalog.mjs` generates `catalog.generated.json` — an extended catalog
beyond the 16 bundled curated apps in `src/data/catalog.json`. It reads winget
manifests from the public [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs)
repository and, when a package's homepage points at GitHub, the Releases API
for download counts and the latest release.

The app merges generated catalogs from up to three sources, in priority order
(earlier wins on id/wingetId conflicts):

1. **Built-in** — the bundled curated `src/data/catalog.json` plus the
   bundled generated snapshot `src/data/catalog.generated.json` (currently an
   empty placeholder; copy a generated file over it to ship more built-in
   apps offline). Always on.
2. **Default hosted** — `DEFAULT_CATALOG_URL` in `src/store/installStore.ts`
   (https://getxcat.netlify.app/catalog.generated.json), fetched silently in
   the background on launch, throttled to once every 6 hours, cached in
   `%LOCALAPPDATA%\GetX\catalog_cache_default.json`. Can be switched off in
   Settings.
3. **Custom** — one optional URL entered in Settings → Catalog, fetched and
   cached separately in `catalog_cache_custom.json`.

Every source is validated independently (must parse and contain at least one
valid app) before its cache is replaced. A failure in one source never
affects the others: the app silently falls back to that source's cache and
then the built-in catalog, with a log line. Generated apps always install
only through winget by their `wingetId`; entries that have no valid wingetId
or that supply installer/ZIP URLs are rejected — only the built-in catalog is
trusted for direct downloads.

## Requirements

- Node 18+ (uses the built-in `fetch`; no third-party dependencies).
- Optional: a GitHub token. Unauthenticated GitHub API calls are limited to
  60/hour per IP — enough for a handful of apps, not for hundreds.

```bash
GITHUB_TOKEN=ghp_yourtoken node scripts/build-catalog.mjs
```

On any network or rate-limit error the script prints a clear `[x]` message and
exits non-zero. The curated `src/data/catalog.json` is never modified.

## Seed format (`scripts/seed.json`)

Each entry is a winget ID, or an object with optional overrides:

```json
{
  "apps": [
    "Microsoft.VisualStudioCode",
    { "wingetId": "VideoLAN.VLC", "category": "Media & Video", "simpleIconSlug": "vlcmediaplayer" }
  ]
}
```

Valid categories: `Browsers`, `Windows Tweaks`, `Media & Video`, `Privacy`,
`Utilities`, `AI & ML`, `Other`.

Fields filled from the manifests: name, publisher, description, homepage,
license, tags, latest version, installer SHA-256 and installer type. Fields
from GitHub (when the manifest homepage is a GitHub repo): all-time download
count across releases and the latest release tag/date. In the app, the
download count is shown only in the expanded app detail view (a small
"1.8M downloads" line under the app name); cards, search results and live
WinGet search results never show one, and there is no download-based sorting.

## Download history (`--prev`)

For apps with GitHub release downloads the generator keeps a small history:

- `downloadSnapshots`: `[{ "date": "YYYY-MM-DD", "count": N }]`, at most the
  30 most recent entries. Today's count is appended, or replaces today's
  entry when the generator runs twice on the same day.
- `weeklyDelta`: growth versus the newest snapshot that is at least ~5 days
  old (so a slightly late weekly run still finds a base point); `null` when
  there is not enough history.

The history is read from the previous output via `--prev`, which defaults to
the existing `catalog.generated.json` when it is present:

```bash
node scripts/build-catalog.mjs                                   # uses ./catalog.generated.json if present
node scripts/build-catalog.mjs --prev /path/to/old.catalog.json  # explicit previous file
node scripts/build-catalog.mjs --prev none                       # start a fresh history
```

If the `--prev` file is missing or unreadable the run continues with a fresh
history (a warning is printed). Apps without GitHub release downloads get no
snapshot fields at all.

## Publishing `catalog.generated.json`

The app fetches it over HTTPS. Easiest options:

1. **Commit it to a repo** (this one or a dedicated one) and use the raw URL,
   e.g. `https://raw.githubusercontent.com/<owner>/<repo>/main/catalog.generated.json`.
   Re-run the generator and push to update.
2. **GitHub Action** on a schedule, e.g. `.github/workflows/catalog.yml`:

```yaml
name: catalog
on:
  schedule: [{ cron: '0 4 * * *' }]
  workflow_dispatch:
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: node scripts/build-catalog.mjs
        env: { GITHUB_TOKEN: '${{ secrets.GITHUB_TOKEN }}' }
      - uses: peaceiris/actions-gh-pages@v4
        with:
          github_token: '${{ secrets.GITHUB_TOKEN }}'
          publish_dir: .
          keep_files: true
```

Then publish the file (e.g. push it to the Netlify site that hosts the
default catalog, or any raw GitHub URL). The app fetches remote sources on
launch (throttled), caches the last good copy per source, and silently keeps
the cached (or built-in) catalog when a fetch fails. Built-in apps always win
on conflicts; generated apps get no Starter-Pack or hero-row placement.

## Current limitations

- Manifest YAML is parsed with a minimal line-based reader (flat keys and
  simple lists), enough for standard winget manifests; exotic block scalars
  may be skipped.
- Download counts only exist for packages whose manifest homepage is a GitHub
  repository, and only cover GitHub release assets.
- The script fails fast on the first bad winget ID — remove or fix the entry
  in `seed.json`.
