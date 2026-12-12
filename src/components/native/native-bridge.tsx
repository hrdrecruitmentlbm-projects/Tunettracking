"use client";

import { useEffect, useRef } from "react";
import type { PluginListenerHandle } from "@capacitor/core";
import { toast } from "sonner";
import { upsertLocation } from "@/lib/db";
import {
  getBackgroundGeolocationPlugin,
  isNativeApp,
  type BgLocation,
} from "@/lib/native";
import type { User } from "@/types";

interface NativeBridgeProps {
  user: User;
}

function clampIntervalMinutes(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 2;
  return Math.min(60, Math.max(1, Math.round(num)));
}

export function NativeBridge({ user }: NativeBridgeProps) {
  const isFieldRole = user.role === "foc" || user.role === "marketing";
  const watcherIdRef = useRef<string | null>(null);
  const pushReadyPromiseRef = useRef<Promise<void>>(Promise.resolve());

  // Push Notification (FCM via Capacitor) — only imported/executed inside APK
  useEffect(() => {
    if (!isNativeApp()) return;

    let cancelled = false;
    const handles: PluginListenerHandle[] = [];
    let resolvePushReady: (() => void) | null = null;
    pushReadyPromiseRef.current = new Promise<void>((resolve) => {
      resolvePushReady = resolve;
    });
    const finishPushGate = () => {
      if (resolvePushReady) {
        const fn = resolvePushReady;
        resolvePushReady = null;
        fn();
      }
    };

    const setupPush = async () => {
      try {
        const { PushNotifications } = await import(
          "@capacitor/push-notifications"
        );
        if (cancelled) return;

        await PushNotifications.createChannel({
          id: "default",
          name: "Notifikasi TuTrack",
          importance: 5,
          visibility: 1,
          vibration: true,
        });

        if (cancelled) return;

        const regHandle = await PushNotifications.addListener(
          "registration",
          async (token) => {
            if (cancelled) return;
            try {
              const res = await fetch("/api/push/register", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  token: token.value,
                  platform: "android",
                }),
              });
              if (!res.ok) {
                console.error(
                  "[NativeBridge] Gagal menyimpan token push:",
                  res.status
                );
              }
            } catch (err) {
              console.error(
                "[NativeBridge] Error saat mengirim token push:",
                err
              );
            }
          }
        );
        if (cancelled) {
          void regHandle.remove().catch(() => {});
          return;
        }
        handles.push(regHandle);

        const regErrHandle = await PushNotifications.addListener(
          "registrationError",
          (error) => {
            console.error("[NativeBridge] Push registration error:", error);
          }
        );
        if (cancelled) {
          void regErrHandle.remove().catch(() => {});
          return;
        }
        handles.push(regErrHandle);

        const receivedHandle = await PushNotifications.addListener(
          "pushNotificationReceived",
          (notification) => {
            toast(notification.title ?? "Notifikasi", {
              description: notification.body,
            });
          }
        );
        if (cancelled) {
          void receivedHandle.remove().catch(() => {});
          return;
        }
        handles.push(receivedHandle);

        const actionHandle = await PushNotifications.addListener(
          "pushNotificationActionPerformed",
          () => {
            window.location.href = "/dashboard";
          }
        );
        if (cancelled) {
          void actionHandle.remove().catch(() => {});
          return;
        }
        handles.push(actionHandle);

        let perm = await PushNotifications.checkPermissions();
        if (cancelled) return;

        if (perm.receive === "prompt") {
          perm = await PushNotifications.requestPermissions();
          if (cancelled) return;
        }

        if (perm.receive === "granted") {
          await PushNotifications.register();
        }
      } catch (err) {
        console.error(
          "[NativeBridge] Gagal inisialisasi push notification:",
          err
        );
      } finally {
        finishPushGate();
      }
    };

    void setupPush();

    return () => {
      cancelled = true;
      finishPushGate();
      for (const handle of handles) {
        void handle.remove().catch(() => {});
      }
    };
  }, [user.id]);

  // GPS Lapangan Android (BackgroundGeolocation + fallback WebView GPS aktif)
  useEffect(() => {
    if (!isNativeApp() || !isFieldRole) return;

    let disposed = false;
    let starting = false;
    let lastLoc: BgLocation | null = null;
    let lastLocReceivedAt = 0;
    let lastSentAt = 0;
    let forceNext = false;
    let inFlightSend = false;
    let fallbackInFlight = false;
    let retryAttempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let timerId: ReturnType<typeof setInterval> | null = null;

    const getIntervalMs = (): number => {
      try {
        const raw = localStorage.getItem("tutrack-location-interval-minutes");
        return clampIntervalMinutes(raw) * 60_000;
      } catch {
        return 2 * 60_000;
      }
    };

    const syncIntervalSettings = async () => {
      try {
        const res = await fetch("/api/location/settings", {
          cache: "no-store",
        });
        if (!res.ok || disposed) return;
        const json = (await res.json()) as {
          settings?: { interval_minutes?: number };
        };
        const mins = json.settings?.interval_minutes;
        if (typeof mins === "number" && mins >= 1 && mins <= 60) {
          localStorage.setItem(
            "tutrack-location-interval-minutes",
            String(clampIntervalMinutes(mins))
          );
        }
      } catch {
        // Keep cached or default interval
      }
    };

    const onSettingsUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ interval_minutes?: number }>;
      if (typeof custom.detail?.interval_minutes === "number") {
        try {
          localStorage.setItem(
            "tutrack-location-interval-minutes",
            String(clampIntervalMinutes(custom.detail.interval_minutes))
          );
        } catch {
          // ignore
        }
      }
    };

    const send = async (loc: BgLocation) => {
      if (inFlightSend || disposed) return;
      inFlightSend = true;
      forceNext = false;
      try {
        const result = await upsertLocation(
          user.id,
          loc.latitude,
          loc.longitude,
          loc.accuracy,
          "web_app"
        );
        if (result.ok) {
          lastSentAt = Date.now();
          try {
            localStorage.setItem("tutrack-location-enabled", "true");
            localStorage.setItem("tutrack-gps-prompt-seen", "true");
            sessionStorage.removeItem("tutrack-location-paused");
          } catch {
            // ignore storage errors
          }
          window.dispatchEvent(
            new CustomEvent("tutrack-location-updated", {
              detail: {
                lat: loc.latitude,
                lng: loc.longitude,
                updatedAt: new Date().toISOString(),
                enabled: true,
              },
            })
          );
        }
      } catch (err) {
        console.error("[NativeBridge] Gagal mengirim lokasi:", err);
      } finally {
        inFlightSend = false;
      }
    };

    const requestForegroundFix = (forceSend: boolean = false) => {
      if (disposed || fallbackInFlight) return;
      if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
        return;
      }
      try {
        if (sessionStorage.getItem("tutrack-location-paused") === "true") {
          return;
        }
      } catch {
        // ignore
      }
      fallbackInFlight = true;
      navigator.geolocation.getCurrentPosition(
        (position) => {
          fallbackInFlight = false;
          if (disposed) return;
          const loc: BgLocation = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: position.coords.accuracy,
            time: position.timestamp,
          };
          lastLoc = loc;
          lastLocReceivedAt = Date.now();
          if (
            forceSend ||
            forceNext ||
            Date.now() - lastSentAt >= getIntervalMs() * 0.85
          ) {
            void send(loc);
          }
        },
        () => {
          fallbackInFlight = false;
        },
        { enableHighAccuracy: true, timeout: 10_000, maximumAge: 20_000 }
      );
    };

    const clearRetry = () => {
      if (retryTimer !== null) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const scheduleRetry = () => {
      if (disposed || retryTimer !== null) return;
      try {
        if (sessionStorage.getItem("tutrack-location-paused") === "true") {
          return;
        }
      } catch {
        // ignore
      }
      const delayMs = Math.min(30_000, 2000 * Math.pow(2, retryAttempt));
      retryAttempt = Math.min(retryAttempt + 1, 4);
      retryTimer = setTimeout(() => {
        retryTimer = null;
        void start();
      }, delayMs);
    };

    const stop = async () => {
      clearRetry();
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      const id = watcherIdRef.current;
      watcherIdRef.current = null;
      if (id) {
        try {
          const plugin = await getBackgroundGeolocationPlugin();
          await plugin?.removeWatcher({ id });
        } catch {
          // ignore
        }
      }
    };

    const ensureTimerRunning = () => {
      if (timerId !== null) return;
      timerId = setInterval(() => {
        if (disposed) return;
        try {
          if (sessionStorage.getItem("tutrack-location-paused") === "true") {
            return;
          }
        } catch {
          // ignore
        }

        // Retry native background watcher if it failed to bind earlier
        if (watcherIdRef.current === null && !starting) {
          void start();
        }

        const intervalMs = getIntervalMs();
        if (Date.now() - lastSentAt < intervalMs * 0.9) return;

        // Only reuse cached lastLoc if it arrived recently; otherwise pull a fresh GPS fix
        if (lastLoc && Date.now() - lastLocReceivedAt <= Math.min(intervalMs, 60_000)) {
          void send(lastLoc);
        } else {
          requestForegroundFix(true);
        }
      }, 30_000);
    };

    const start = async () => {
      if (disposed || starting || watcherIdRef.current !== null) return;
      starting = true;
      clearRetry();

      try {
        sessionStorage.removeItem("tutrack-location-paused");
      } catch {
        // ignore
      }

      // Ensure polling loop is running even before native plugin finishes binding
      ensureTimerRunning();

      // Wait briefly for Push permission prompt so Android never drops concurrent permission dialogs
      await Promise.race([
        pushReadyPromiseRef.current,
        new Promise<void>((resolve) => setTimeout(resolve, 4000)),
      ]);
      if (disposed) {
        starting = false;
        return;
      }

      try {
        const plugin = await getBackgroundGeolocationPlugin();
        if (!plugin || disposed) {
          starting = false;
          requestForegroundFix(true);
          return;
        }

        const id = await plugin.addWatcher(
          {
            backgroundTitle: "TuTrack aktif",
            backgroundMessage: "Lokasi dibagikan ke tim NOC selama jam kerja.",
            requestPermissions: true,
            stale: true,
            distanceFilter: 15,
          },
          (location, error) => {
            if (disposed) return;

            if (error) {
              if (error.code === "NOT_AUTHORIZED") {
                try {
                  localStorage.setItem("tutrack-location-enabled", "false");
                } catch {
                  // ignore
                }
                toast.error(
                  'Izin lokasi latar belakang ditolak. Pilih "Selalu izinkan" di pengaturan agar pelacakan berjalan.',
                  {
                    action: {
                      label: "Buka",
                      onClick: () => {
                        void plugin.openSettings().catch(() => {});
                      },
                    },
                  }
                );
              } else {
                // Transient native service error -> drop dead watcher id so retry/fallback takes over
                watcherIdRef.current = null;
                scheduleRetry();
              }
              return;
            }

            if (location) {
              lastLoc = location;
              lastLocReceivedAt = Date.now();
              if (
                forceNext ||
                lastSentAt === 0 ||
                Date.now() - lastSentAt >= getIntervalMs() * 0.85
              ) {
                void send(location);
              }
            }
          }
        );

        starting = false;
        retryAttempt = 0;

        if (disposed) {
          void plugin.removeWatcher({ id }).catch(() => {});
          return;
        }

        watcherIdRef.current = id;

        // If native watcher hasn't delivered a fix within 2.5s, pull a fresh foreground fix right away
        setTimeout(() => {
          if (!disposed && lastSentAt === 0) {
            requestForegroundFix(true);
          }
        }, 2500);
      } catch (err) {
        starting = false;
        console.error("[NativeBridge] Gagal memulai pelacakan GPS:", err);
        requestForegroundFix(true);
        scheduleRetry();
      }
    };

    const onWake = () => {
      if (disposed) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return;
      }
      try {
        if (sessionStorage.getItem("tutrack-location-paused") === "true") {
          return;
        }
      } catch {
        // ignore
      }
      if (watcherIdRef.current === null && !starting) {
        void start();
      }
      if (Date.now() - lastSentAt >= Math.min(getIntervalMs() * 0.85, 60_000)) {
        requestForegroundFix(true);
      }
    };

    const onControl = (event: Event) => {
      const custom = event as CustomEvent<{
        action?: "start" | "stop" | "ping";
      }>;
      const action = custom.detail?.action;
      if (action === "stop") {
        try {
          sessionStorage.setItem("tutrack-location-paused", "true");
          localStorage.setItem("tutrack-location-enabled", "false");
        } catch {
          // ignore
        }
        void stop();
        window.dispatchEvent(
          new CustomEvent("tutrack-location-updated", {
            detail: { enabled: false },
          })
        );
      } else if (action === "start") {
        try {
          sessionStorage.removeItem("tutrack-location-paused");
        } catch {
          // ignore
        }
        if (watcherIdRef.current === null) {
          void start();
        } else {
          requestForegroundFix(true);
        }
      } else if (action === "ping") {
        forceNext = true;
        if (lastLoc && Date.now() - lastLocReceivedAt <= 30_000) {
          void send(lastLoc);
        } else {
          requestForegroundFix(true);
        }
      }
    };

    void syncIntervalSettings();
    window.addEventListener("tutrack-location-settings-updated", onSettingsUpdated);
    window.addEventListener("tutrack-location-control", onControl);
    window.addEventListener("focus", onWake);
    window.addEventListener("online", onWake);
    document.addEventListener("visibilitychange", onWake);
    document.addEventListener("resume", onWake);
    void start();

    return () => {
      disposed = true;
      window.removeEventListener(
        "tutrack-location-settings-updated",
        onSettingsUpdated
      );
      window.removeEventListener("tutrack-location-control", onControl);
      window.removeEventListener("focus", onWake);
      window.removeEventListener("online", onWake);
      document.removeEventListener("visibilitychange", onWake);
      document.removeEventListener("resume", onWake);
      void stop();
    };
  }, [user.id, isFieldRole]);

  return null;
}
