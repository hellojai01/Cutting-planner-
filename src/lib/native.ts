import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Network } from '@capacitor/network';
import { Preferences } from '@capacitor/preferences';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';

const NATIVE_TOKEN_KEY = 'cutting_planner_session_token';

export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function hideNativeSplash(): Promise<void> {
  if (!isNativeApp()) return;
  try {
    await SplashScreen.hide();
  } catch {
    // ignore if unavailable
  }
}

export async function getNativeSessionToken(): Promise<string | null> {
  if (!isNativeApp()) return null;
  try {
    const { value } = await Preferences.get({ key: NATIVE_TOKEN_KEY });
    return value ?? null;
  } catch {
    return null;
  }
}

export async function setNativeSessionToken(token: string | null): Promise<void> {
  if (!isNativeApp()) return;
  try {
    if (token) {
      await Preferences.set({ key: NATIVE_TOKEN_KEY, value: token });
    } else {
      await Preferences.remove({ key: NATIVE_TOKEN_KEY });
    }
  } catch {
    // ignore native preference write failure
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Unable to read downloaded file data.'));
    reader.readAsDataURL(blob);
  });
}

export async function saveAndShareBlobNative(blob: Blob, filename: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const base64Data = await blobToBase64(blob);
  const written = await Filesystem.writeFile({
    path: safeName,
    data: base64Data,
    directory: Directory.Cache,
  });
  await Share.share({
    title: safeName,
    url: written.uri,
    dialogTitle: `Open or Share ${safeName}`,
  });
  return true;
}

export function registerNativeBackHandler(onBack: () => boolean): () => void {
  if (!isNativeApp()) return () => {};
  let removed = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  void CapApp.addListener('backButton', ({ canGoBack }) => {
    const handled = onBack();
    if (!handled && !canGoBack) {
      void CapApp.exitApp();
    }
  }).then((handle) => {
    if (removed) {
      void handle.remove();
    } else {
      listenerHandle = handle;
    }
  });

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove();
    }
  };
}

export function subscribeNativeNetwork(onChange: (connected: boolean) => void): () => void {
  if (!isNativeApp()) return () => {};
  let removed = false;
  let handleRef: { remove: () => Promise<void> } | null = null;

  void Network.getStatus()
    .then((status) => {
      if (!removed) onChange(status.connected);
    })
    .catch(() => {});

  void Network.addListener('networkStatusChange', (status) => {
    if (!removed) onChange(status.connected);
  }).then((handle) => {
    if (removed) {
      void handle.remove();
    } else {
      handleRef = handle;
    }
  });

  return () => {
    removed = true;
    if (handleRef) {
      void handleRef.remove();
    }
  };
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isNativeApp()) {
    await Browser.open({ url });
  } else {
    window.location.assign(url);
  }
}
