export type AppCategory =
  | 'Browsers'
  | 'Windows Tweaks'
  | 'Media & Video'
  | 'Privacy'
  | 'Utilities'
  | 'AI & ML'
  | 'Other'
  | 'WinGet';

export type SafetyStatus = 'Verified Safe' | 'Safe';

export type InstallMethod = 'winget' | 'portable_zip';

export interface CatalogApp {
  id: string;
  name: string;
  publisher: string;
  category: AppCategory;
  tagline: string;
  version: string;
  storeVersion: string | null;
  storeVersionsBehind: number;
  storeNote: string;
  downloadCount: number;
  downloadLabel: string;
  sha256: string;
  safetyStatus: SafetyStatus;
  safetySummary: string;
  arch: string;
  accentColor: string;
  iconInitial: string;
  size: string;
  /** simple-icons slug, e.g. "googlechrome" */
  simpleIconSlug: string | null;
  installMethod: InstallMethod;
  wingetId: string | null;
  downloadUrl?: string | null;
  executableName?: string | null;
  launchExe: string;
  homepage?: string;
  description?: string;
  screenshots?: string[];
  isWingetResult?: boolean;
  /** Optional Stage 3a metadata (filled by scripts/build-catalog.mjs). */
  license?: string;
  tags?: string[];
  /** Newest version known from the winget-pkgs manifest / GitHub release. */
  latestVersion?: string;
  /** ISO 8601 timestamp of when the metadata was last refreshed upstream. */
  updatedAt?: string;
  /** Download-count history from the generator (chronological, ≤30 entries). */
  downloadSnapshots?: Array<{ date: string; count: number }>;
  /** Growth over about 7 days, null when there is not enough history. */
  weeklyDelta?: number | null;
  /** Where the entry came from: the bundled curated list, a bundled or
   *  remote generated one ('built-in'), or the default/custom hosted one. */
  source?: 'curated' | 'built-in' | 'default' | 'custom';
}

export type AppCatalogItem = CatalogApp;

export type InstallPhase =
  | 'idle'
  | 'queued'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'done'
  | 'error';

export interface WingetStatus {
  available: boolean;
  version: string | null;
  error: string | null;
}

export interface InstalledAppInfo {
  /** Store/phase key: catalog id for exact-ID matches, else the item's own id. */
  appId: string;
  /** Real WinGet id, or a stable synthetic id `local:<normalized name>`. */
  id: string;
  name: string;
  installedVersion: string;
  /** From winget's Available column; empty for non-winget rows. */
  availableVersion: string;
  installMethod: string;
  /** "winget" | "msstore" | "Local PC" | "GetX Portable" */
  source: string;
  isCurated: boolean;
  isPortable: boolean;
  /** Set when the item matched a catalog app. */
  catalogId: string | null;
  /** "id" (upgrades allowed) or "name" (never upgraded via the catalog id). */
  matchedBy: 'id' | 'name' | null;
  /** Runtimes/SDKs/drivers/KB noise — hidden behind a toggle by default. */
  isSystem: boolean;
}

export interface InstalledScanResult {
  apps: InstalledAppInfo[];
  /** Set when winget failed but the registry succeeded. */
  warning: string | null;
}

export interface AppUpdateInfo {
  appId: string;
  id: string;
  name: string;
  installedVersion: string;
  availableVersion: string;
}

export interface InstallProgressPayload {
  appId: string;
  stage: string;
  progress: number;
  message: string;
}

export interface WingetSearchResult {
  name: string;
  id: string;
  version: string;
  source: string;
}

export interface WingetPackageDetails {
  publisher: string | null;
  description: string | null;
  homepage: string | null;
  license: string | null;
  installerUrl: string | null;
  previewImage: string | null;
  screenshots: string[];
}

export type UpdateReminderFrequency = 'daily' | 'weekly' | 'off';
export type SafetyReminderFrequency = 'weekly' | 'monthly' | 'off';

export interface ReminderSettings {
  updateReminder: UpdateReminderFrequency;
  safetyReminder: SafetyReminderFrequency;
  minimizeToTray: boolean;
  lastUpdateNotifiedAt: number | null;
  lastSafetyNotifiedAt: number | null;
}

export interface AppAuditEntry {
  appId: string;
  wingetId: string | null;
  name: string;
  installPath: string | null;
  exePath: string | null;
  signatureStatus: 'Valid' | 'NotSigned' | 'Unknown' | string;
  signer: string | null;
  sizeMb: number;
  daysSinceLastUse: number | null;
  isUnused60d: boolean;
  cpuSeconds: number;
  memoryMb: number;
  energyImpact: 'Low' | 'Moderate' | 'High' | null;
}

export interface SafetyAuditReport {
  scannedAt: number;
  hasBattery: boolean;
  totalApps: number;
  signedCount: number;
  unsignedCount: number;
  unused60dCount: number;
  apps: AppAuditEntry[];
}

export type AiProvider = 'gemini' | 'openai' | 'anthropic' | 'ollama' | 'custom';

export type ThemePreference = 'system' | 'dark' | 'light';

export interface UiConfig {
  theme: ThemePreference;
  onboardingCompleted: boolean;
  /** Installed list: show runtimes/SDKs/MSIX system packages (default off). */
  showSystemComponents: boolean;
  /** Legacy single remote catalog URL — read once for Stage 3 migration, then cleared. */
  remoteCatalogUrl: string;
  /** Optional user-entered remote catalog URL (custom source). */
  customCatalogUrl: string;
  /** Whether the default hosted catalog is fetched/merged (default on). */
  defaultCatalogEnabled: boolean;
}

/** How often the background update scan runs. */
export type UpdateSchedule = 'manual' | 'daily' | 'weekly' | 'monthly' | 'onLaunch';

/**
 * Update policy for an app. `notify` scans and notifies but never installs,
 * `autoUpdate` installs without asking, `never` skips automatic handling.
 */
export type UpdateMode = 'notify' | 'autoUpdate' | 'never';

export interface AutoUpdateAttempt {
  version: string;
  attempts: number;
}

/** Mirrors the `updates` section of the Rust-side audit_state.json. */
export interface UpdatePrefs {
  schedule: UpdateSchedule;
  defaultMode: UpdateMode;
  lastAutoScanAt: number | null;
  /** Timestamp (ms) of the last "updates available" notification (throttle). */
  lastNotifyAt: number | null;
  perApp: Record<string, UpdateMode>;
  /** appId -> version already covered by a notification (no repeats). */
  notifiedUpdates: Record<string, string>;
  /** appId -> auto-update attempts per version (retry at most once). */
  autoUpdateAttempts: Record<string, AutoUpdateAttempt>;
}

export interface AiConfig {
  provider: AiProvider;
  apiKey: string;
  model: string;
  baseUrl: string;
  enableWebGrounding: boolean;
}

export interface AiAppAnalysis {
  verdict: string;
  pros: string[];
  cons: string[];
  alternative: {
    name: string;
    wingetId: string;
    summary: string;
  };
  comparison: Array<{
    criterion: string;
    currentApp: string;
    alternativeApp: string;
  }>;
}

export interface AiRecommendation {
  name: string;
  wingetId: string;
  tagline: string;
  licenseType: string;
}

export interface AiSearchResponse {
  recommendations: AiRecommendation[];
}

export interface StarterPack {
  id: string;
  kicker: string;
  title: string;
  subtitle: string;
  ambientGlow: string;
  appIds: string[];
}
