import { Capacitor } from '@capacitor/core';
import { LiveUpdate } from '@capawesome/capacitor-live-update';

const VERSION_URL =
  'https://github.com/Faizan1818736/swar-riyaz/releases/latest/download/version.json';
const FETCH_TIMEOUT_MS = 5000;

interface RemoteVersionManifest {
  bundleId: string;
  url: string;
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
 * Silently checks GitHub Releases `version.json` for a newer OTA bundle.
 * Returns `true` when a new zip bundle has been downloaded and queued for next load.
 */
export async function checkForOtaUpdate(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(VERSION_URL, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) return false;

    const remote = (await res.json()) as Partial<RemoteVersionManifest>;
    if (
      typeof remote.bundleId !== 'string' ||
      !remote.bundleId.trim() ||
      typeof remote.url !== 'string' ||
      !remote.url.trim()
    ) {
      return false;
    }

    const [currentInfo, nextInfo] = await Promise.all([
      LiveUpdate.getCurrentBundle(),
      LiveUpdate.getNextBundle(),
    ]);

    const currentBundleId =
      currentInfo.bundleId ?? import.meta.env.VITE_BUNDLE_ID ?? 'builtin';
    const nextBundleId = nextInfo.bundleId ?? null;

    if (remote.bundleId === currentBundleId || remote.bundleId === nextBundleId) {
      return false;
    }

    await LiveUpdate.downloadBundle({
      artifactType: 'zip',
      bundleId: remote.bundleId,
      url: remote.url,
    });
    await LiveUpdate.setNextBundle({ bundleId: remote.bundleId });
    return true;
  } catch {
    // Stay completely silent on offline / timeout / release-not-yet-published errors
    return false;
  } finally {
    window.clearTimeout(timeoutId);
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
