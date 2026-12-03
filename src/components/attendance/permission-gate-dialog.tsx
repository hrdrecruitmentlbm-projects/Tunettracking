"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  AttendancePermissionState,
  SinglePermissionStatus,
  openNativeAppSettings,
  requestAttendancePermissions,
} from "@/lib/attendance-permissions";
import { isNativeApp } from "@/lib/native";
import {
  Bell,
  CheckCircle2,
  Loader2,
  MapPin,
  Settings,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";

interface PermissionGateDialogProps {
  open: boolean;
  state: AttendancePermissionState | null;
  onStateChange: (state: AttendancePermissionState) => void;
  onGranted: () => void;
  onDeny: () => void;
}

function statusBadge(status: SinglePermissionStatus) {
  if (status === "granted") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-tunet-green/15 px-2 py-0.5 text-[11px] font-medium text-tunet-green">
        <CheckCircle2 className="h-3 w-3" />
        Diizinkan
      </span>
    );
  }
  if (status === "denied") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-red-500/15 px-2 py-0.5 text-[11px] font-medium text-red-400">
        <XCircle className="h-3 w-3" />
        Ditolak
      </span>
    );
  }
  if (status === "unsupported") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md bg-tunet-surface-hover px-2 py-0.5 text-[11px] font-medium text-tunet-text-muted">
        Tidak tersedia
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-400">
      Belum diizinkan
    </span>
  );
}

export function PermissionGateDialog({
  open,
  state,
  onStateChange,
  onGranted,
  onDeny,
}: PermissionGateDialogProps) {
  const [requesting, setRequesting] = useState(false);

  const hasDenied =
    state?.notifications === "denied" || state?.gps === "denied";
  const native = isNativeApp();

  const handleAllow = async () => {
    setRequesting(true);
    try {
      const next = await requestAttendancePermissions();
      onStateChange(next);
      if (next.allGranted) {
        onGranted();
      } else if (next.notifications === "denied" || next.gps === "denied") {
        toast.error(
          native
            ? "Izin masih ditolak. Buka Pengaturan Aplikasi untuk mengaktifkan Notifikasi dan Lokasi."
            : "Izin masih ditolak. Aktifkan izin Notifikasi dan Lokasi di pengaturan browser."
        );
      } else {
        toast.error(
          "Izin Notifikasi dan GPS wajib diizinkan sebelum melakukan absensi."
        );
      }
    } finally {
      setRequesting(false);
    }
  };

  const handleOpenSettings = async () => {
    const opened = await openNativeAppSettings();
    if (!opened) {
      toast.info(
        "Silakan buka Pengaturan browser / perangkat Anda untuk mengaktifkan izin Notifikasi dan Lokasi."
      );
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !requesting) {
          onDeny();
        }
      }}
    >
      <DialogContent className="bg-tunet-surface border-tunet-border sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-tunet-text">
            <ShieldAlert className="h-5 w-5 text-amber-400" />
            Izin Notifikasi &amp; GPS Diperlukan
          </DialogTitle>
          <DialogDescription className="text-tunet-text-muted">
            Untuk melakukan absen, Anda wajib mengizinkan Notifikasi dan Lokasi GPS
            terlebih dahulu.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-tunet-border bg-tunet-bg p-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-tunet-green/15 text-tunet-green">
                <Bell className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-tunet-text">Notifikasi</p>
                <p className="text-xs text-tunet-text-muted">
                  Untuk pengingat tugas &amp; status absen
                </p>
              </div>
            </div>
            {state && statusBadge(state.notifications)}
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-tunet-border bg-tunet-bg p-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-tunet-signal/15 text-tunet-signal">
                <MapPin className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-medium text-tunet-text">Lokasi GPS</p>
                <p className="text-xs text-tunet-text-muted">
                  Untuk koordinat, watermark foto &amp; pelacakan
                </p>
              </div>
            </div>
            {state && statusBadge(state.gps)}
          </div>

          {hasDenied && (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-2">
              <p>
                {native
                  ? "Izin sebelumnya ditolak. Buka Pengaturan aplikasi lalu aktifkan Notifikasi dan pilih Lokasi 'Selalu izinkan' / 'Saat aplikasi digunakan'."
                  : "Izin sebelumnya diblokir di browser. Klik ikon gembok di sebelah alamat situs lalu ubah Notifikasi dan Lokasi menjadi Izinkan."}
              </p>
              {native && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleOpenSettings}
                  className="h-8 border-amber-400/50 text-amber-200 hover:bg-amber-500/20"
                >
                  <Settings className="mr-1.5 h-3.5 w-3.5" />
                  Buka Pengaturan Aplikasi
                </Button>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onDeny}
            disabled={requesting}
            className="border-tunet-border text-tunet-text-muted hover:text-tunet-text"
          >
            Tidak Izinkan
          </Button>
          <Button
            type="button"
            onClick={handleAllow}
            disabled={requesting}
            className="bg-tunet-green text-white hover:bg-tunet-green-dark"
          >
            {requesting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Memeriksa izin...
              </>
            ) : (
              "Izinkan"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
