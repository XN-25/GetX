# GetX Roadmap

## Stack
Tauri v2 + React/TypeScript/Tailwind + Rust, Windows app. A store/manager over WinGet with a curated 16-app catalog plus live WinGet search.

## Done
- Phase 1: storefront UI.
- Phase 2: real install/update engine (winget installs, portable ZIPs, install queue, Installed/Updates/Starter Packs views).
- Stage A: light theme with a Settings selector.
- Onboarding quick guide fixes (behavior after Save and Test, repeat-on-launch).
- Stage 2: update management (built; not fully runtime-tested).
- Installed scan redesign: it unions winget list, registry Uninstall keys and MSIX packages, with catalog matching by ID or name. Name-only matches (e.g. Chrome matched to Google.Chrome.Dev.EXE) get no upgrade actions.

## Next (in order)
1. Installed list: reserve the checkbox column on every row so names align.
2. Hide MSIX system packages (codec extensions, language/Local Experience Packs, frameworks) by default behind a "Show system components" toggle.
3. Quick guide: ask how updates should behave (notify only, auto, manual) and how often to scan (daily, weekly, monthly, manual). Mirror both in Settings.
4. Full runtime test of Stage 2 update management.

## Later
- Phase 3: live catalog replacing the hardcoded 16 apps. It would use winget-pkgs manifests, GitHub release download counts and VirusTotal safety checks, fed by a scheduled job (e.g. a GitHub Action).

## Known limitations
- check_updates uses --source winget, so ARP-only apps may not appear in Updates.
- WinGet can mismatch installed apps to catalog packages (e.g. Chrome to Chrome Dev), so never upgrade through a name-matched ID.
