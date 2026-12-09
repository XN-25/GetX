# GetX

A modern Windows app store and manager built on top of WinGet — Tauri v2 + React/TypeScript/Tailwind + Rust.

- **Discover**: curated 16-app catalog plus live WinGet search; multi-source catalog merge (built-in, default hosted, one custom URL).
- **Install / Update**: real installs through WinGet, portable ZIP support, an install queue, and per-app update modes (Notify / Auto-update / Never).
- **Dashboard**: safety & hygiene report — Authenticode signature check, actual last-used times from the Windows UserAssist log, 60+ day unused-app detection.
- **Self-update (Stage 4)**: the app checks GitHub Releases for new GetX versions and updates itself; updates are never forced.

## Development

```bash
npm install
npm run tauri dev      # dev app (requires the Vite dev server, started automatically)
```

Checks:

```bash
npm run build                                    # TypeScript + Vite
cargo check --manifest-path src-tauri/Cargo.toml # Rust
cargo test  --manifest-path src-tauri/Cargo.toml --lib
```

## Releasing a new version (self-update pipeline)

The in-app updater points at `https://github.com/XN-25/GetX/releases/latest/download/latest.json`. A GitHub Actions workflow (`.github/workflows/release.yml`) builds the Windows installer, signs the updater artifacts and publishes `latest.json` on every pushed `v*` tag.

1. Bump the version in **all three** places: `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Commit the bump: `git commit -am "vX.Y.Z"`
3. Tag it: `git tag vX.Y.Z`
4. Push both: `git push && git push origin vX.Y.Z`
5. The Action builds and publishes the release; running apps pick it up on their next update check.

Tags with a hyphen (e.g. `v0.2.0-beta.1`) publish as GitHub pre-releases; plain tags publish as stable. Note the **app version itself must be numeric-only** (`0.2.0`) — the MSI bundler rejects pre-release suffixes. To ship another beta, bump the numeric version (e.g. `0.2.1`) and tag it `v0.2.1-beta.2`; the updater compares versions, so a re-tag of the same version would not be offered to existing installs.

The updater signing key is **not** in the repo. Add these two secrets in GitHub → Settings → Secrets and variables → Actions:

- `TAURI_SIGNING_PRIVATE_KEY` — the minisign private key (generated with `npm run tauri signer generate`)
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — its password (may be empty)

## License

[MIT](LICENSE)
