import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { LiveUpdate } from '@capawesome/capacitor-live-update';

const VERSION_URL =
  'https://github.com/Faizan1818736/swar-riyaz/releases/latest/download/version.json';

interface RemoteVersionManifest {
  bundleId: string;
  url: string;
}

export type OtaStatusKind = 'up-to-date' | 'update-ready' | 'offline-or-error' | 'web';

export interface OtaCheckResult {
  status: OtaStatusKind;
  currentBundleId: string;
  remoteBundleId?: string;
  message?: string;
}

let cachedStatus: OtaCheckResult | null = null;

function formatErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : 'Unable to reach update server.';
  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) return 'Unable to reach update server.';
  return compact.length > 90 ? `${compact.slice(0, 89)}…` : compact;
}

function getFallbackBundleId(): string {
  const envId = import.meta.env.VITE_BUNDLE_ID;
  return typeof envId === 'string' && envId.trim() ? envId.trim() : 'builtin';
}

function setCached(result: OtaCheckResult): OtaCheckResult {
  cachedStatus = result;
  return result;
}

/**
 * Signals to @capawesome/capacitor-live-update that the active bundle booted cleanly
 * so `readyTimeout` does not roll back a working OTA update.
 */
export async function initLiveUpdate(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LiveUpdate.ready();
  } catch {
    // Ignore errors so startup is never blocked
  }
}

/**
 * Returns the latest known OTA status (or current bundle info if not checked yet).
 */
export async function getOtaStatus(): Promise<OtaCheckResult> {
  if (!Capacitor.isNativePlatform()) {
    return setCached({
      status: 'web',
      currentBundleId: 'Web / Vercel',
      message: 'Web app updates automatically via Vercel.',
    });
  }

  if (cachedStatus) {
    return cachedStatus;
  }

  try {
    const [currentInfo, nextInfo] = await Promise.all([
      LiveUpdate.getCurrentBundle(),
      LiveUpdate.getNextBundle(),
    ]);
    const currentBundleId = currentInfo.bundleId ?? getFallbackBundleId();
    const nextBundleId = nextInfo.bundleId ?? null;

    if (nextBundleId && nextBundleId !== currentBundleId) {
      return setCached({
        status: 'update-ready',
        currentBundleId,
        remoteBundleId: nextBundleId,
        message: `Version ${nextBundleId} is downloaded and ready to apply.`,
      });
    }

    return setCached({
      status: 'up-to-date',
      currentBundleId,
      message: 'Tap Check for Updates to query GitHub Releases.',
    });
  } catch (err) {
    return setCached({
      status: 'offline-or-error',
      currentBundleId: getFallbackBundleId(),
      message: formatErrorMessage(err),
    });
  }
}

/**
 * Checks GitHub Releases `version.json` natively via CapacitorHttp (bypasses Android WebView CORS
 * without enabling global CapacitorHttp). Never throws so launch-time checks stay silent.
 */
export async function checkForOtaUpdate(): Promise<OtaCheckResult> {
  if (!Capacitor.isNativePlatform()) {
    return setCached({
      status: 'web',
      currentBundleId: 'Web / Vercel',
      message: 'Web app updates automatically via Vercel.',
    });
  }

  let currentBundleId = getFallbackBundleId();
  let nextBundleId: string | null = null;

  try {
    const [currentInfo, nextInfo] = await Promise.all([
      LiveUpdate.getCurrentBundle(),
      LiveUpdate.getNextBundle(),
    ]);
    currentBundleId = currentInfo.bundleId ?? getFallbackBundleId();
    nextBundleId = nextInfo.bundleId ?? null;
  } catch {
    // Keep fallback bundle ID and continue attempting version check
  }

  try {
    const response = await CapacitorHttp.get({
      url: `${VERSION_URL}?t=${Date.now()}`,
      responseType: 'text',
      connectTimeout: 8000,
      readTimeout: 8000,
    });

    if (response.status < 200 || response.status >= 300) {
      return setCached({
        status: 'offline-or-error',
        currentBundleId,
        message: `Update check returned HTTP ${response.status}.`,
      });
    }

    const parsed: unknown =
      typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
    const remote = (parsed ?? {}) as Partial<RemoteVersionManifest>;

    if (
      typeof remote.bundleId !== 'string' ||
      !remote.bundleId.trim() ||
      typeof remote.url !== 'string' ||
      !remote.url.trim()
    ) {
      return setCached({
        status: 'offline-or-error',
        currentBundleId,
        message: 'Invalid version.json manifest from GitHub Releases.',
      });
    }

    const remoteBundleId = remote.bundleId.trim();
    const remoteUrl = remote.url.trim();

    if (remoteBundleId === currentBundleId) {
      return setCached({
        status: 'up-to-date',
        currentBundleId,
        remoteBundleId,
        message: 'You are on the latest version.',
      });
    }

    if (remoteBundleId === nextBundleId) {
      return setCached({
        status: 'update-ready',
        currentBundleId,
        remoteBundleId,
        message: `Version ${remoteBundleId} is ready — restart to apply.`,
      });
    }

    await LiveUpdate.downloadBundle({
      artifactType: 'zip',
      bundleId: remoteBundleId,
      url: remoteUrl,
    });
    await LiveUpdate.setNextBundle({ bundleId: remoteBundleId });

    return setCached({
      status: 'update-ready',
      currentBundleId,
      remoteBundleId,
      message: `Version ${remoteBundleId} downloaded — restart to apply.`,
    });
  } catch (err) {
    return setCached({
      status: 'offline-or-error',
      currentBundleId,
      message: formatErrorMessage(err),
    });
  }
}

/**
 * Reloads the WebView into the queued OTA bundle.
 */
export async function applyOtaUpdate(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await LiveUpdate.reload();
  } catch {
    // Ignore reload errors
  }
}
