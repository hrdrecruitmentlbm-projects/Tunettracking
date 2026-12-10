export interface BgLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  time: number | null;
}

export interface BgError {
  code?: string;
  message?: string;
}

export interface BackgroundGeolocationPlugin {
  addWatcher(
    options: {
      backgroundMessage?: string;
      backgroundTitle?: string;
      requestPermissions?: boolean;
      stale?: boolean;
      distanceFilter?: number;
    },
    callback: (location?: BgLocation, error?: BgError) => void
  ): Promise<string>;
  removeWatcher(options: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}

interface NativeWindow extends Window {
  androidBridge?: unknown;
  webkit?: {
    messageHandlers?: {
      bridge?: unknown;
    };
  };
  CapacitorCustomPlatform?: {
    name?: string;
  };
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: Record<string, unknown>;
  };
}

let cachedBgPlugin: BackgroundGeolocationPlugin | null = null;

/**
 * Detects native Capacitor WebView without eagerly importing @capacitor/core
 * on standard web browsers or during Next.js SSR.
 */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    const win = window as NativeWindow;
    if (win.androidBridge) return true;
    if (win.webkit?.messageHandlers?.bridge) return true;
    if (
      win.CapacitorCustomPlatform?.name &&
      win.CapacitorCustomPlatform.name !== "web"
    ) {
      return true;
    }
    if (typeof win.Capacitor?.isNativePlatform === "function") {
      return win.Capacitor.isNativePlatform();
    }
    return false;
  } catch {
    return false;
  }
}

export async function getBackgroundGeolocationPlugin(): Promise<BackgroundGeolocationPlugin | null> {
  if (!isNativeApp()) return null;

  if (cachedBgPlugin) return cachedBgPlugin;

  const win = window as NativeWindow;
  const existing = win.Capacitor?.Plugins?.BackgroundGeolocation as
    | BackgroundGeolocationPlugin
    | undefined;
  if (existing) {
    cachedBgPlugin = existing;
    return cachedBgPlugin;
  }

  const { registerPlugin } = await import("@capacitor/core");
  cachedBgPlugin = registerPlugin<BackgroundGeolocationPlugin>(
    "BackgroundGeolocation"
  );
  return cachedBgPlugin;
}
