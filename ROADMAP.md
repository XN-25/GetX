# GetX Roadmap

## Stack
Tauri v2 + React/TypeScript/Tailwind + Rust, Windows app. A store/manager over WinGet with a curated 16-app catalog plus live WinGet search.

## Done
- Phase 1: storefront UI.
- Phase 2: real install/update engine (winget installs, portable ZIPs, install queue, Installed/Updates/Starter Packs views).
- Stage A: light theme with a Settings selector.
- Onboarding quick guide (theme, basics, sharing, updates behavior, check frequency, start-with-Windows, AI) with Settings mirrors.
- Stage 2: update management (built; not fully runtime-tested).
- Installed list cleanup: every row reserves the checkbox column; MSIX system packages (MSIX\Microsoft ids, codecs, language packs, VCLibs, UI.Xaml, VC++ redists, runtimes, SDKs) hidden behind a persisted "Show system components" toggle; Local PC items stay visible without uninstall actions.
- Launch on startup: tauri-plugin-autostart with --minimized; autostart launches start hidden in the tray; scheduled scans keep running from the tray; toggle in Settings + onboarding.
- Scheduled scans: daily/weekly/monthly schedule with last-run stamp, missed checks run shortly after startup, notifications only for apps set to Notify, auto-update for Auto-update, nothing for Manual.
- Stage 3a: live generated catalog (built; not runtime-tested in the app). scripts/build-catalog.mjs reads seed.json (winget IDs + category overrides), pulls manifests from microsoft/winget-pkgs and GitHub Releases (optional GITHUB_TOKEN) and writes catalog.generated.json. Generated apps appear in Discover search and category pills, install/update via their wingetId, and never land in Starter Packs or hero rows. Generated entries are display-annotated in the installed list by exact winget ID; name-only matches still get no upgrade actions.
- Stage 3 (multi-source catalogs, built; not runtime-tested in the app): three merged sources in priority order — built-in (curated + bundled catalog.generated.json snapshot), default hosted (DEFAULT_CATALOG_URL, fetched silently on launch, throttled to 6h, cached separately, on/off switch in Settings) and one custom URL per user (separate cache, Remove button). Each source is validated independently before its cache is replaced; one failing source never affects the others and the app falls back to cache, then built-in. Settings → Catalog shows all three rows with counts/last-refreshed plus a Refresh button for the enabled remote sources. The legacy single remoteCatalogUrl setting migrates: the default URL or empty is cleared, anything else moves into the custom field. Custom-catalog apps install only via wingetId; entries with invalid wingetIds or installer/ZIP URLs are rejected, and http://localhost is accepted in debug builds only.

## Next (in order)
1. Full runtime test of Stage 2 update management.
2. Runtime test of the multi-source catalog merge: default hosted catalog fetch/throttle/caching, custom URL add/remove, per-source fallback on failure, and the Settings status rows.
3. Stage 3b (below).

## Stage 3b (not started)
- VirusTotal safety badges for generated apps, derived from installer SHA-256 hashes in the winget manifests. Needs a VirusTotal API key (Settings field), per-key rate-limit handling (4/hr public, 500/day premium) and a cached verdict store so scans stay cheap.
- Weekly and all-time "Most Downloaded" rows on Discover, driven by stored download-count snapshots from the generator (snapshot history table so trends can be computed).

## Later
- Phase 3 follow-ups: scheduled GitHub Action to regenerate and publish the catalog daily (sample workflow in scripts/README.md).

## Known limitations
- check_updates uses --source winget, so ARP-only apps may not appear in Updates.
- WinGet can mismatch installed apps to catalog packages (e.g. Chrome to Chrome Dev), so never upgrade through a name-matched ID.
- Generated catalog entries have no catalog-driven upgrade actions in the installed list; updates for them surface through the regular winget update check via their wingetId.
