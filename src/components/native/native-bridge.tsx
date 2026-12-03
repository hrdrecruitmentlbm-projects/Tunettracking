"use client";

import { useEffect, useRef } from "react";
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { toast } from "sonner";
import { upsertLocation } from "@/lib/db";
import { isNativeApp } from "@/lib/native";
import type { User } from "@/types";

interface BgLocation {
  latitude: number;
  longitude: number;
  accuracy: number;
  time: number | null;
}

interface BgError {
  code?: string;
  message?: string;
}

interface BackgroundGeolocationPlugin {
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

const BackgroundGeolocation =
  registerPlugin<BackgroundGeolocationPlugin>("BackgroundGeolocation");

interface NativeBridgeProps {
  user: User;
}

export function NativeBridge({ user }: NativeBridgeProps) {
  const isFieldRole = user.role === "foc" || user.role === "marketing";
  const watcherIdRef = useRef<string | null>(null);

  // Push Notification (FCM via Capacitor)
  useEffect(() => {
    if (!isNativeApp()) return;

    let cancelled = false;
    const handles: PluginListenerHandle[] = [];

    const setupPush = async () => {
      try {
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
        console.error("[NativeBridge] Gagal inisialisasi push notification:", err);
      }
    };

    void setupPush();

    return () => {
      cancelled = true;
      for (const handle of handles) {
        void handle.remove().catch(() => {});
      }
    };
  }, [user.id]);

  // GPS Latar Belakang Android (Capacitor BackgroundGeolocation)
  useEffect(() => {
    if (!isNativeApp() || !isFieldRole) return;

    let disposed = false;
    let starting = false;
    let lastLoc: BgLocation | null = null;
    let lastSentAt = 0;
    let forceNext = false;
    let timerId: ReturnType<typeof setInterval> | null = null;

    const getIntervalMs = (): number => {
      try {
        const raw = localStorage.getItem("tutrack-location-interval-minutes");
        const num = Number(raw);
        const mins =
          Number.isFinite(num) && num >= 1 && num <= 60 ? Math.round(num) : 2;
        return mins * 60000;
      } catch {
        return 2 * 60000;
      }
    };

    const send = async (loc: BgLocation) => {
      lastSentAt = Date.now();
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
          try {
            localStorage.setItem("tutrack-location-enabled", "true");
            localStorage.setItem("tutrack-gps-prompt-seen", "true");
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
      }
    };

    const stop = async () => {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
      const id = watcherIdRef.current;
      watcherIdRef.current = null;
      if (id) {
        try {
          await BackgroundGeolocation.removeWatcher({ id });
        } catch {
          // ignore
        }
      }
    };

    const start = async () => {
      if (disposed || starting || watcherIdRef.current !== null) return;
      starting = true;

      try {
        sessionStorage.removeItem("tutrack-location-paused");
      } catch {
        // ignore
      }

      try {
        const id = await BackgroundGeolocation.addWatcher(
          {
            backgroundTitle: "TuTrack aktif",
            backgroundMessage: "Lokasi dibagikan ke tim NOC selama jam kerja.",
            requestPermissions: true,
            stale: false,
            distanceFilter: 20,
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
                        void BackgroundGeolocation.openSettings().catch(
                          () => {}
                        );
                      },
                    },
                  }
                );
              }
              return;
            }

            if (location) {
              lastLoc = location;
              if (forceNext || Date.now() - lastSentAt >= getIntervalMs() * 0.9) {
                void send(location);
              }
            }
          }
        );

        starting = false;

        if (disposed) {
          void BackgroundGeolocation.removeWatcher({ id }).catch(() => {});
          return;
        }

        watcherIdRef.current = id;

        if (timerId !== null) {
          clearInterval(timerId);
        }
        timerId = setInterval(() => {
          if (!disposed && lastLoc && Date.now() - lastSentAt >= getIntervalMs()) {
            void send(lastLoc);
          }
        }, 30_000);
      } catch (err) {
        starting = false;
        console.error("[NativeBridge] Gagal memulai pelacakan GPS:", err);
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
        void start();
      } else if (action === "ping") {
        forceNext = true;
        if (lastLoc) {
          void send(lastLoc);
        }
      }
    };

    window.addEventListener("tutrack-location-control", onControl);

    let isPaused = false;
    try {
      isPaused = sessionStorage.getItem("tutrack-location-paused") === "true";
    } catch {
      // ignore
    }
    if (!isPaused) {
      void start();
    }

    return () => {
      disposed = true;
      window.removeEventListener("tutrack-location-control", onControl);
      void stop();
    };
  }, [user.id, isFieldRole]);

  return null;
}
