import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';

const RoverWifi = registerPlugin('RoverWifi');

export function isNativeAndroid() {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function requestWifiPermission() {
  if (!isNativeAndroid()) return { granted: false };
  try {
    return await RoverWifi.requestLocationPermission();
  } catch (_) {
    return { granted: false };
  }
}

export async function getCurrentWifiStatus() {
  if (!isNativeAndroid()) {
    return {
      native: false,
      ssid: null,
      permissionGranted: false,
      locationEnabled: true,
      wifiEnabled: true,
    };
  }
  try {
    const res = await RoverWifi.getCurrentSsid();
    return {
      native: true,
      ssid: res?.ssid || null,
      permissionGranted: Boolean(res?.permissionGranted),
      locationEnabled: res?.locationEnabled !== false,
      wifiEnabled: res?.wifiEnabled !== false,
    };
  } catch (_) {
    return {
      native: true,
      ssid: null,
      permissionGranted: false,
      locationEnabled: true,
      wifiEnabled: true,
    };
  }
}

export async function bindActiveWifi() {
  if (!isNativeAndroid()) return { bound: false };
  try {
    return await RoverWifi.bindToWifi();
  } catch (_) {
    return { bound: false };
  }
}

export async function openSystemWifiSettings() {
  if (!isNativeAndroid()) return false;
  try {
    await RoverWifi.openWifiSettings();
    return true;
  } catch (_) {
    return false;
  }
}

/**
 * Triggers Android WifiNetworkSpecifier prompt for target SSID.
 * Falls back to Intent.ACTION_WIFI_SETTINGS if plugin call fails or API < Android 10.
 */
export async function connectToRoverWifi(ssid = 'Aurora_AC621', password = null) {
  if (!isNativeAndroid()) {
    return { method: 'web', connected: false, openedSettings: false };
  }

  try {
    const payload = password ? { ssid, password } : { ssid };
    const res = await RoverWifi.connectToRover(payload);
    if (res?.connected) {
      return { method: 'specifier', connected: true, openedSettings: false };
    }
    if (res?.fallbackRequired) {
      const opened = await openSystemWifiSettings();
      return { method: 'settings', connected: false, openedSettings: opened };
    }
  } catch (_) {
    const opened = await openSystemWifiSettings();
    return { method: 'settings', connected: false, openedSettings: opened };
  }

  const opened = await openSystemWifiSettings();
  return { method: 'settings', connected: false, openedSettings: opened };
}

export function listenAppResume(callback) {
  let capHandle = null;
  let removed = false;

  if (Capacitor.isNativePlatform()) {
    Promise.resolve(
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && !removed) callback();
      }),
    )
      .then((handle) => {
        if (removed) {
          handle?.remove?.();
        } else {
          capHandle = handle;
        }
      })
      .catch(() => {});
  }

  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      callback();
    }
  };
  document.addEventListener('visibilitychange', onVisibility);

  return () => {
    removed = true;
    document.removeEventListener('visibilitychange', onVisibility);
    if (capHandle?.remove) {
      capHandle.remove();
    }
  };
}

export function listenAppLifecycle({ onBackground, onForeground, onBackButton }) {
  const handles = [];
  let removed = false;

  if (Capacitor.isNativePlatform()) {
    Promise.resolve(
      CapApp.addListener('appStateChange', ({ isActive }) => {
        if (removed) return;
        if (isActive) {
          onForeground?.();
        } else {
          onBackground?.();
        }
      }),
    )
      .then((h) => {
        if (removed) h?.remove?.();
        else handles.push(h);
      })
      .catch(() => {});

    Promise.resolve(
      CapApp.addListener('backButton', () => {
        if (!removed) onBackButton?.();
      }),
    )
      .then((h) => {
        if (removed) h?.remove?.();
        else handles.push(h);
      })
      .catch(() => {});
  }

  return () => {
    removed = true;
    handles.forEach((h) => h?.remove?.());
  };
}

export function exitAndroidApp() {
  if (Capacitor.isNativePlatform()) {
    try {
      CapApp.exitApp();
    } catch (_) {}
  }
}
