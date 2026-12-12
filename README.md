<div align="center">
  <img src="./docs/assets/logo.png" alt="GetX logo" width="84" height="84" />
  <h1>GetX</h1>
  <p><strong>Set up, trust, and maintain your Windows PC in minutes.</strong></p>
  <p>A fast, lightweight Windows app store and maintenance assistant built with Tauri v2, Rust, and React — powered by WinGet.</p>

  <p>
    <a href="https://xn-25.github.io/GetX/"><strong>Website</strong></a> ·
    <a href="https://github.com/XN-25/GetX/releases/latest"><strong>Download for Windows</strong></a> ·
    <a href="https://github.com/XN-25/GetX/releases">All Releases</a> ·
    <a href="https://github.com/XN-25/GetX/issues">Report Bug</a>
  </p>

  <p>
    <img src="https://img.shields.io/github/v/release/XN-25/GetX?style=flat-square" alt="Latest Release" />
    <img src="https://img.shields.io/badge/platform-Windows%2010%2B-0078D4?style=flat-square" alt="Windows 10+" />
    <img src="https://img.shields.io/github/license/XN-25/GetX?style=flat-square" alt="MIT License" />
  </p>
</div>

<p align="center">
  <img src="./docs/assets/snip-discover.png" alt="GetX Discover screen" width="92%" />
</p>

> **Windows only.** WinGet (App Installer) is required for WinGet and Microsoft Store packages. Bundled portable ZIP utilities remain available even if WinGet is unavailable.

---

## Why GetX?

Most Windows package managers are built for power users juggling 15 CLI tools. **GetX** focuses on helping everyday Windows users discover, trust, install, update, and move their apps from one clean desktop interface.

- **One search across WinGet, Microsoft Store, and Portable ZIPs** — no vendor download pages or installer hunting.
- **Set up a new PC in minutes** — one-click Starter Packs, custom bundles, copyable WinGet commands, shareable `getx://` links, and **PC Clone**.
- **Install with clarity** — sequential queue with progress, cancel/retry, SHA-256 checks for bundled portable ZIPs, WinGet manifest hash checks, and UAC elevation only when Windows requires admin rights.
- **See everything installed in one place** — combines WinGet, Registry Uninstall entries, and AppX/MSIX packages, with an optional filter for Windows system noise.
- **Update on your schedule** — global and per-app rules (`Notify only`, `Auto-update`, `Never update`), selective bulk updates, tray mode, and signed self-updates.
- **Local app hygiene (without scare tactics)** — Windows Authenticode signing visibility (`Signed`, `Not signed`, `Unknown`), Windows UserAssist 60+ day unused-app checks, and resource usage.
- **Optional BYOK AI** — bring your own key for *Ask AI* app picks and *AI Pros, Cons & Comparison* (off by default, never required).
- **Local by default** — no account, no cloud sync, no telemetry.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/assets/snip-starter-packs.png" alt="Starter Packs" /><br />
      <sub><strong>Starter Packs & Custom Packs</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/assets/snip-dashboard.png" alt="Safety & Usage Dashboard" /><br />
      <sub><strong>Safety Audit & Usage Dashboard</strong></sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="./docs/assets/snip-updates.png" alt="Updates & Per-App Modes" /><br />
      <sub><strong>Updates & Per-App Policies</strong></sub>
    </td>
    <td align="center" width="50%">
      <img src="./docs/assets/snip-app-detail.png" alt="App Detail View" /><br />
      <sub><strong>App Detail & Verification Info</strong></sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="2">
      <img src="./docs/assets/snip-ai-compare.png" alt="AI Compare (BYOK)" width="65%" /><br />
      <sub><strong>Optional BYOK AI Comparison</strong></sub>
    </td>
  </tr>
</table>

---

## Download & Install

1. Grab the latest Windows installer (`GetX_<version>_x64-setup.exe` or `.msi`) from [**GitHub Releases**](https://github.com/XN-25/GetX/releases/latest) or the [**GetX website**](https://xn-25.github.io/GetX/).
2. Run the installer.
3. Complete or skip the quick 10-step first-run guide (replayable anytime from Settings).

### A Note on Windows SmartScreen
Windows SmartScreen may show **“Windows protected your PC”** (and Microsoft Edge may note the file *“isn’t commonly downloaded”*) on early releases. GetX is an independent MIT open-source project without a paid Extended Validation (EV) code-signing certificate yet—SmartScreen is a reputation check on new executables, not a malware detection.

Download only from the official [GitHub Releases](https://github.com/XN-25/GetX/releases/latest) page. Click **More info → Run anyway** if you choose to run it, or build directly from source below.

---

## Feature Overview

### Discover, Custom Catalogs & Launching
- Search bundled curated apps alongside live **WinGet** and **Microsoft Store (`msstore`)** packages.
- Browse categories (`Browsers`, `Windows Tweaks`, `Media & Video`, `Privacy`, `Utilities`, `AI & ML`, `Other`).
- Add one custom HTTPS JSON catalog URL in **Settings → Catalog** (includes `scripts/build-catalog.mjs` for generating catalogs from `winget-pkgs`). Generated/custom entries install strictly via WinGet ID.
- Launches Win32 `.exe` apps, GetX-installed portable ZIP apps, WindowsApps aliases, and Store/MSIX packages (`shell:AppsFolder`).

### Starter Packs, Custom Packs & PC Clone
GetX ships with three curated Starter Packs:

| Pack | Included Apps |
| --- | --- |
| **New Laptop Essentials** | Google Chrome · Bitwarden · 7-Zip · VLC Media Player |
| **Windows Superchargers** | Microsoft PowerToys · Everything · ShareX |
| **Creator Suite** | OBS Studio · Audacity · HandBrake · Upscayl |

- **Custom Packs:** Build bundles from curated, installed, or live WinGet search results (or save *Ask AI* picks as a pack).
- **Serverless Sharing:** Share via `getx://pack?...` / `getx://install?...` links, `.getx.json` manifests, or copyable CMD/PowerShell WinGet commands for PCs without GetX.
- **PC Clone:** Select your WinGet-backed installed apps and generate one link or command to set up another Windows PC fast (app-list migration, not settings or disk imaging).

### Installed Inventory & Batch Actions
- Combines WinGet, Registry Uninstall keys, and AppX/MSIX packages, labeled `WinGet`, `Store`, `Local PC`, or `Portable`.
- Hides system runtimes, redistributables, SDKs, drivers, KB updates, and system MSIX packages behind **Show system components** by default.
- **Batch Uninstall:** Select multiple apps with checkboxes and review an explicit confirmation dialog listing every app name and publisher before anything is removed.

### Smart Updates, Tray & Self-Updater
- **Schedules:** `Manual only`, `On app launch`, `Daily`, `Weekly`, or `Monthly` background checks.
- **Per-App & Global Policies:** `Notify only`, `Auto-update`, or `Never update`.
- **Selective Bulk Updates:** `Update selected` or `Update All` with per-row progress and a final `succeeded / failed / skipped` summary.
- **Tray & Autostart:** Optional launch on Windows sign-in (starts hidden in tray), configurable **Minimize to tray on close** vs quit, and native Windows notifications.
- **Signed Self-Updates:** Checks GitHub Releases (`latest.json`) using minisign verification. Open windows require your click to download/restart; while hidden in the tray, available updates can install and relaunch back to the tray.

### Safety Audit & Scope
- Runs local PowerShell Authenticode checks (`Signed`, `Not signed`, `Unknown`), detects 60+ day unused apps via Windows UserAssist launch records, and shows local memory/CPU/battery impact.
- Verifies bundled portable ZIP downloads against SHA-256 before extraction.
- **What GetX is NOT:** It is not an antivirus/malware scanner (no VirusTotal or Defender scan), does not update drivers, does not manage Chocolatey/Scoop/pip/npm/Cargo, and is Windows-only.

### Optional BYOK AI
Off by default and never required. Add your own key in **AI Key → BYOK AI Settings** for:
- **Ask AI** (plain-language recommendations, saveable as a Custom Pack)
- **AI Pros, Cons & Comparison** (on-demand verdict and comparison table)

Supports **Google Gemini** (with optional Web Search Grounding), **OpenAI**, **Anthropic Claude**, **Ollama (Local)**, and **Custom OpenAI-Compatible** endpoints.

---

## Privacy & Local Data

- No accounts, no cloud sync, no analytics or telemetry.
- Settings, update preferences, cached catalogs, portable apps, and extracted icons stay locally under `%LOCALAPPDATA%\GetX\`.
- Custom packs live in WebView `localStorage`; portable Start Menu shortcuts sit under `%APPDATA%`.
- Optional AI keys are stored locally in `%LOCALAPPDATA%\GetX\ai_config.json` and sent only to the provider you select when you explicitly run an AI action.

---

## Build From Source

**Prerequisites:** Windows 10+, Node.js 18+, Rust toolchain, WebView2, and WinGet.

```powershell
git clone https://github.com/XN-25/GetX.git
cd GetX
npm.cmd install
npm.cmd run tauri build