export type AppCategory =
  | 'Browsers'
  | 'Windows Tweaks'
  | 'Media & Video'
  | 'Privacy'
  | 'Utilities'
  | 'AI & ML'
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
  appId: string;
  id: string;
  name: string;
  installedVersion: string;
  installMethod: string;
  source: string;
  isCurated: boolean;
  isPortable: boolean;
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
