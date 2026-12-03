"use client";

import { registerPlugin } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { isNativeApp } from "@/lib/native";

export type SinglePermissionStatus =
  | "granted"
  | "prompt"
  | "denied"
  | "unsupported";

export interface AttendancePermissionState {
  notifications: SinglePermissionStatus;
  gps: SinglePermissionStatus;
  allGranted: boolean;
}

interface BackgroundGeolocationSettingsPlugin {
  openSettings(): Promise<void>;
}

const BackgroundGeolocationSettings =
  registerPlugin<BackgroundGeolocationSettingsPlugin>("BackgroundGeolocation");

async function checkNotificationPermission(): Promise<SinglePermissionStatus> {
  if (typeof window === "undefined") return "unsupported";

  if (isNativeApp()) {
    try {
      const perm = await PushNotifications.checkPermissions();
      if (perm.receive === "granted") return "granted";
      if (perm.receive === "denied") return "denied";
      return "prompt";
    } catch {
      return "prompt";
    }
  }

  if (!("Notification" in window)) {
    return "unsupported";
  }

  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return "prompt";
}

async function checkGpsPermission(): Promise<SinglePermissionStatus> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return "unsupported";
  }

  if ("permissions" in navigator && navigator.permissions?.query) {
    try {
      const perm = await navigator.permissions.query({ name: "geolocation" });
      if (perm.state === "granted") return "granted";
      if (perm.state === "denied") return "denied";
      return "prompt";
    } catch {
      // Permissions API unavailable on this WebView/browser
    }
  }

  return "prompt";
}

export async function checkAttendancePermissions(): Promise<AttendancePermissionState> {
  const [notifications, gps] = await Promise.all([
    checkNotificationPermission(),
    checkGpsPermission(),
  ]);

  const notifOk =
    notifications === "granted" || notifications === "unsupported";
  const gpsOk = gps === "granted";

  return {
    notifications,
    gps,
    allGranted: notifOk && gpsOk,
  };
}

export async function requestAttendancePermissions(): Promise<AttendancePermissionState> {
  let notifications = await checkNotificationPermission();
  if (notifications !== "granted" && notifications !== "unsupported") {
    if (isNativeApp()) {
      try {
        const perm = await PushNotifications.requestPermissions();
        if (perm.receive === "granted") {
          notifications = "granted";
          void PushNotifications.register().catch(() => {});
        } else if (perm.receive === "denied") {
          notifications = "denied";
        } else {
          notifications = "prompt";
        }
      } catch {
        notifications = "denied";
      }
    } else if ("Notification" in window) {
      try {
        const res = await Notification.requestPermission();
        if (res === "granted") notifications = "granted";
        else if (res === "denied") notifications = "denied";
        else notifications = "prompt";
      } catch {
        notifications = "denied";
      }
    }
  }

  let gps = await checkGpsPermission();
  if (gps !== "granted" && gps !== "unsupported") {
    const geoOutcome = await new Promise<"granted" | "denied" | "timeout">(
      (resolve) => {
        navigator.geolocation.getCurrentPosition(
          () => resolve("granted"),
          (err) => {
            if (err.code === err.PERMISSION_DENIED) {
              resolve("denied");
            } else {
              resolve("timeout");
            }
          },
          { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
        );
      }
    );

    if (geoOutcome === "granted") {
      gps = "granted";
    } else if (geoOutcome === "denied") {
      gps = "denied";
    } else {
      // GPS signal timed out, verify whether permission itself was granted
      const rechecked = await checkGpsPermission();
      gps = rechecked;
    }
  }

  if (gps === "granted" && typeof window !== "undefined") {
    try {
      localStorage.setItem("tutrack-location-enabled", "true");
      localStorage.setItem("tutrack-gps-prompt-seen", "true");
      sessionStorage.removeItem("tutrack-location-paused");
    } catch {
      // ignore
    }
    window.dispatchEvent(
      new CustomEvent("tutrack-location-control", {
        detail: { action: "start" },
      })
    );
  }

  const notifOk =
    notifications === "granted" || notifications === "unsupported";
  const gpsOk = gps === "granted";

  return {
    notifications,
    gps,
    allGranted: notifOk && gpsOk,
  };
}

export async function openNativeAppSettings(): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    await BackgroundGeolocationSettings.openSettings();
    return true;
  } catch {
    return false;
  }
}
