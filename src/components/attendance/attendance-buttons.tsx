"use client";

import { useState } from "react";
import { Attendance, AttendanceType, AttendanceWithUser } from "@/types";
import { cn } from "@/lib/utils";
import { formatTimeWIB } from "@/lib/time";
import { upsertLocation } from "@/lib/db";
import { isNativeApp } from "@/lib/native";
import { COPY } from "@/lib/copy";
import {
  AttendancePermissionState,
  checkAttendancePermissions,
} from "@/lib/attendance-permissions";
import { PermissionGateDialog } from "./permission-gate-dialog";
import { Button } from "@/components/ui/button";
import {
  ArrowRightToLine,
  ArrowLeftFromLine,
  Check,
  MapPin,
  Loader2,
  FileText,
  Undo2,
} from "lucide-react";
import { toast } from "sonner";

interface AttendanceButtonsProps {
  today: AttendanceWithUser[];
  onRecorded: (record: Attendance) => void;
  onBerangkatClick?: () => void;
  onIzinClick?: () => void;
  onIzinCancelled?: () => void;
}

interface ButtonState {
  type: "berangkat" | "pulang";
  recorded: Attendance | null;
  disabled: boolean;
}

export function AttendanceButtons({
  today,
  onRecorded,
  onBerangkatClick,
  onIzinClick,
  onIzinCancelled,
}: AttendanceButtonsProps) {
  const [submitting, setSubmitting] = useState<AttendanceType | null>(null);
  const [cancellingIzin, setCancellingIzin] = useState(false);
  const [checkingPerms, setCheckingPerms] = useState(false);
  const [permGateOpen, setPermGateOpen] = useState(false);
  const [permState, setPermState] = useState<AttendancePermissionState | null>(null);
  const [pendingAction, setPendingAction] = useState<"berangkat" | "pulang" | null>(null);

  const berangkat = today.find((t) => t.type === "berangkat") ?? null;
  const pulang = today.find((t) => t.type === "pulang") ?? null;
  const izin = today.find((t) => t.type === "izin") ?? null;

  const states: ButtonState[] = [
    { type: "berangkat", recorded: berangkat, disabled: !!berangkat || !!izin },
    { type: "pulang", recorded: pulang, disabled: !!pulang || !!izin },
  ];

  const executePulang = async () => {
    setSubmitting("pulang");

    let lat: number | null = null;
    let lng: number | null = null;

    if (typeof navigator !== "undefined" && navigator.geolocation) {
      try {
        const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 8000,
            maximumAge: 60_000,
          });
        });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
      } catch {
        // Signal unavailable even though permission is granted
      }
    }

    try {
      const res = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "pulang",
          location_lat: lat,
          location_lng: lng,
          source: isNativeApp() ? "apk" : "web",
        }),
      });

      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        if (res.status === 409) {
          toast.error(body.error || COPY.attendance.duplicate);
        } else {
          toast.error(body.error || COPY.attendance.failedRecord);
        }
        return;
      }

      const record = (await res.json()) as Attendance;
      onRecorded(record);
      if (lat != null && lng != null && record.user_id) {
        void upsertLocation(record.user_id, lat, lng, undefined, "web_app");
        localStorage.setItem("tutrack-location-enabled", "true");
        localStorage.setItem("tutrack-gps-prompt-seen", "true");
        sessionStorage.removeItem("tutrack-location-paused");
        window.dispatchEvent(
          new CustomEvent("tutrack-location-control", {
            detail: { action: "start" },
          })
        );
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("tutrack-attendance-updated"));
      }
      if (lat != null && lng != null) {
        toast.success(COPY.attendance.locationSaved(lat, lng));
      }
      toast.success(`${COPY.attendance.pulangLabel} ${COPY.attendance.recorded}`);
    } catch (err) {
      console.error("Attendance record error:", err);
      toast.error(COPY.attendance.failedRecord);
    } finally {
      setSubmitting(null);
    }
  };

  const ensurePermissionsThenRun = async (action: "berangkat" | "pulang") => {
    if (izin) {
      toast.error("Hari ini Anda tercatat Izin");
      return;
    }
    if (action === "pulang" && !berangkat) {
      toast.error("Absen berangkat dulu sebelum absen pulang");
      return;
    }

    setCheckingPerms(true);
    try {
      const current = await checkAttendancePermissions();
      if (current.allGranted) {
        if (action === "berangkat") {
          onBerangkatClick?.();
        } else {
          void executePulang();
        }
      } else {
        setPermState(current);
        setPendingAction(action);
        setPermGateOpen(true);
      }
    } finally {
      setCheckingPerms(false);
    }
  };

  const handlePermGranted = () => {
    const action = pendingAction;
    setPermGateOpen(false);
    setPendingAction(null);
    if (action === "berangkat") {
      onBerangkatClick?.();
    } else if (action === "pulang") {
      void executePulang();
    }
  };

  const handlePermDeny = () => {
    setPermGateOpen(false);
    setPendingAction(null);
    toast.error(
      "Absen belum bisa dilakukan sebelum izin Notifikasi dan GPS diizinkan."
    );
  };

  const handleCancelIzin = async () => {
    if (!izin) return;
    setCancellingIzin(true);
    try {
      const res = await fetch(`/api/attendance/${izin.id}`, {
        method: "DELETE",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(body.error || "Gagal membatalkan izin");
        return;
      }
      toast.success(COPY.attendance.izinCancelled);
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event("tutrack-attendance-updated"));
      }
      onIzinCancelled?.();
    } catch {
      toast.error("Gagal membatalkan izin");
    } finally {
      setCancellingIzin(false);
    }
  };

  return (
    <>
      <div className="space-y-4">
        {izin && (
          <div className="rounded-xl border border-status-assigned/40 bg-status-assigned/10 p-4 flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-status-assigned/20 text-status-assigned">
                <FileText className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-semibold text-tunet-text">
                    {COPY.attendance.izinTodayBannerTitle}
                  </p>
                  <span className="font-mono-data text-[11px] text-status-assigned">
                    {COPY.attendance.recordedAt(formatTimeWIB(izin.timestamp))}
                  </span>
                </div>
                {izin.notes && (
                  <p className="text-sm text-tunet-text/90">
                    Alasan: <span className="font-medium">{izin.notes}</span>
                  </p>
                )}
                {izin.recorded_by_user && (
                  <p className="text-xs text-tunet-text-muted">
                    {COPY.attendance.izinRecordedByLeader(izin.recorded_by_user.name)}
                  </p>
                )}
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={cancellingIzin}
              onClick={handleCancelIzin}
              className="border-status-assigned/40 text-status-assigned hover:bg-status-assigned/15"
            >
              {cancellingIzin ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Undo2 className="mr-1.5 h-3.5 w-3.5" />
              )}
              {COPY.attendance.izinCancelButton}
            </Button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {states.map((s) => (
            <ButtonCard
              key={s.type}
              state={s}
              loading={submitting === s.type || (checkingPerms && !s.disabled)}
              onClick={() => void ensurePermissionsThenRun(s.type)}
            />
          ))}
        </div>

        {!berangkat && !pulang && !izin && onIzinClick && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-status-assigned/40 bg-status-assigned/5 px-4 py-3">
            <div className="flex items-center gap-2.5 text-xs text-tunet-text-muted">
              <FileText className="h-4 w-4 text-status-assigned shrink-0" />
              <span>
                Tidak berangkat hari ini? Kirim keterangan izin dengan alasannya tanpa perlu foto selfie.
              </span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onIzinClick}
              className="border-status-assigned/50 text-status-assigned hover:bg-status-assigned/15"
            >
              <FileText className="mr-1.5 h-3.5 w-3.5" />
              {COPY.attendance.izinLabel}
            </Button>
          </div>
        )}
      </div>

      <PermissionGateDialog
        open={permGateOpen}
        state={permState}
        onStateChange={setPermState}
        onGranted={handlePermGranted}
        onDeny={handlePermDeny}
      />
    </>
  );
}

function ButtonCard({
  state,
  loading,
  onClick,
}: {
  state: ButtonState;
  loading: boolean;
  onClick: () => void;
}) {
  const isBerangkat = state.type === "berangkat";
  const Icon = isBerangkat ? ArrowRightToLine : ArrowLeftFromLine;
  const label = isBerangkat
    ? COPY.attendance.berangkatLabel
    : COPY.attendance.pulangLabel;
  const time = formatTimeWIB(state.recorded?.timestamp);

  const accent = isBerangkat
    ? "from-tunet-green/15 via-tunet-green/5 to-transparent"
    : "from-tunet-ember/15 via-tunet-ember/5 to-transparent";
  const ring = isBerangkat
    ? "ring-tunet-green/40 hover:ring-tunet-green/70"
    : "ring-tunet-ember/40 hover:ring-tunet-ember/70";
  const iconBg = isBerangkat
    ? "bg-tunet-green/15 text-tunet-green"
    : "bg-tunet-ember/15 text-tunet-ember";
  const textAccent = isBerangkat ? "text-tunet-green" : "text-tunet-ember";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={state.disabled || loading}
      className={cn(
        "group relative overflow-hidden rounded-xl border border-tunet-border bg-tunet-surface",
        "p-6 text-left transition-all ring-1 ring-transparent",
        "hover:-translate-y-0.5 hover:shadow-lg",
        ring,
        (state.disabled || loading) && "opacity-60 cursor-not-allowed hover:translate-y-0 hover:shadow-none"
      )}
    >
      <div
        className={cn(
          "pointer-events-none absolute inset-0 bg-gradient-to-br opacity-70",
          accent
        )}
      />
      <div className="relative flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div
            className={cn(
              "flex h-11 w-11 items-center justify-center rounded-lg",
              iconBg
            )}
          >
            <Icon className="h-5 w-5" />
          </div>
          {state.recorded ? (
            <div className="flex items-center gap-1.5 text-xs text-tunet-text-muted">
              <Check className="h-3.5 w-3.5 text-tunet-green" />
              {COPY.attendance.recorded}
            </div>
          ) : state.disabled ? (
            <span className="text-[11px] uppercase tracking-wider text-status-assigned">
              {COPY.attendance.izinShort}
            </span>
          ) : loading ? (
            <Loader2 className="h-4 w-4 animate-spin text-tunet-text-muted" />
          ) : (
            <span className="text-[11px] uppercase tracking-wider text-tunet-text-muted">
              {COPY.attendance.belumAbsen}
            </span>
          )}
        </div>

        <div>
          <p className={cn("text-sm font-medium", textAccent)}>{label}</p>
          <p className="mt-1 font-mono-data text-3xl font-semibold tabular-nums text-tunet-text">
            {state.recorded ? time : "— —"}
          </p>
          {state.recorded && (
            <p className="mt-1 text-[11px] text-tunet-text-muted">
              {COPY.attendance.recordedAt(time)}
            </p>
          )}
        </div>

        {state.recorded?.location_lat != null &&
          state.recorded?.location_lng != null && (
            <div className="flex items-center gap-1.5 text-[11px] text-tunet-text-muted">
              <MapPin className="h-3 w-3" />
              <span className="font-mono-data tabular-nums">
                {state.recorded.location_lat.toFixed(4)},{" "}
                {state.recorded.location_lng.toFixed(4)}
              </span>
            </div>
          )}
      </div>
    </button>
  );
}
