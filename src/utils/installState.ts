import type { InstalledAppInfo, InstallPhase } from '../types/catalog';

/**
 * Single source of truth for "is this app installed on this PC", used by both
 * the Starter Pack card on Discover and the Starter Packs page so their
 * All-Installed / Install Pack states can never disagree. An app counts as
 * installed when the scan found it OR its install just finished this session.
 */
export function isAppInstalled(
  appId: string,
  installedApps: Record<string, InstalledAppInfo>,
  phases: Record<string, InstallPhase>
): boolean {
  return Boolean(installedApps[appId]) || phases[appId] === 'done';
}

const ACTIVE_PHASES: InstallPhase[] = ['queued', 'downloading', 'verifying', 'installing'];

export interface PackInstallState {
  installedCount: number;
  allDone: boolean;
  anyActive: boolean;
}

export function getPackInstallState(
  appIds: string[],
  installedApps: Record<string, InstalledAppInfo>,
  phases: Record<string, InstallPhase>
): PackInstallState {
  let installedCount = 0;
  let anyActive = false;

  for (const id of appIds) {
    if (isAppInstalled(id, installedApps, phases)) installedCount++;
    if (ACTIVE_PHASES.includes(phases[id] ?? 'idle')) anyActive = true;
  }

  return {
    installedCount,
    allDone: appIds.length > 0 && installedCount === appIds.length,
    anyActive,
  };
}
