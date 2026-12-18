"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import { X, Plus, ListTodo, Loader2, Trash2, RefreshCw } from "lucide-react";
import { COPY } from "@/lib/copy";
import { reverseGeocode } from "@/lib/geocode";
import { PhotoPickerButton } from "./photo-picker-button";
import {
  captureVideoWithWatermark,
  processFileWithWatermark,
} from "./attendance-watermark";
import { toast } from "sonner";

const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;
const SAFE_FALLBACK_BYTES = 3.5 * 1024 * 1024;
const FALLBACK_TYPES = ["image/jpeg", "image/png", "image/webp"];

export interface AttendanceCoords {
  lat: number;
  lng: number;
}

interface TodoFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (
    todos: string[],
    photo: File | null,
    coords?: AttendanceCoords | null
  ) => void;
}

function getFreshGpsCoords(timeoutMs = 7000): Promise<AttendanceCoords | null> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}

export function TodoFormDialog({
  open,
  onOpenChange,
  onSubmit,
}: TodoFormDialogProps) {
  const [items, setItems] = useState<string[]>([""]);
  const [submitting, setSubmitting] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [cameraFullscreen, setCameraFullscreen] = useState(true);
  const [coords, setCoords] = useState<AttendanceCoords | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [userName] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = localStorage.getItem("tutrack-user");
      if (raw) {
        const parsed = JSON.parse(raw) as { name?: string };
        return parsed.name ?? null;
      }
    } catch {
      // ignore
    }
    return null;
  });
  const coordsPromiseRef = useRef<Promise<AttendanceCoords | null> | null>(null);

  useEffect(() => {
    if (!open) return;

    let cancelled = false;
    const p = getFreshGpsCoords(7000).then(async (resolved) => {
      if (cancelled || !resolved) return resolved;
      setCoords(resolved);
      const addr = await reverseGeocode(resolved.lat, resolved.lng);
      if (!cancelled && addr) {
        setAddress(addr);
      }
      return resolved;
    });
    coordsPromiseRef.current = p;

    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleCapture = useCallback(
    async (source: HTMLVideoElement | File, mirrored = false) => {
      if (source instanceof File) {
        if (source.type && !source.type.startsWith("image/")) {
          toast.error("File harus berupa foto");
          return;
        }
        if (source.size > MAX_ORIGINAL_BYTES) {
          toast.error(
            "Foto terlalu besar. Ambil ulang dengan resolusi kamera lebih kecil."
          );
          return;
        }
      }

      setProcessing(true);
      try {
        let resolvedCoords = coords;
        if (!resolvedCoords && coordsPromiseRef.current) {
          resolvedCoords = await Promise.race([
            coordsPromiseRef.current,
            new Promise<null>((r) => setTimeout(() => r(null), 2500)),
          ]);
        }
        if (!resolvedCoords) {
          resolvedCoords = await getFreshGpsCoords(3500);
          if (resolvedCoords) setCoords(resolvedCoords);
        }

        let resolvedAddress = address;
        if (resolvedCoords && !resolvedAddress) {
          resolvedAddress = await Promise.race([
            reverseGeocode(resolvedCoords.lat, resolvedCoords.lng),
            new Promise<null>((r) => setTimeout(() => r(null), 2000)),
          ]);
          if (resolvedAddress) setAddress(resolvedAddress);
        }

        const wmOptions = {
          lat: resolvedCoords?.lat ?? null,
          lng: resolvedCoords?.lng ?? null,
          address: resolvedAddress,
          userName,
          mirrored,
        };

        const { preview, file: watermarked } =
          source instanceof File
            ? await processFileWithWatermark(source, wmOptions)
            : await captureVideoWithWatermark(source, wmOptions);

        setPhoto(watermarked);
        setPhotoPreview(preview);
      } catch {
        if (
          source instanceof File &&
          FALLBACK_TYPES.includes(source.type) &&
          source.size <= SAFE_FALLBACK_BYTES
        ) {
          setPhoto(source);
          setPhotoPreview(URL.createObjectURL(source));
        } else {
          toast.error("Gagal mengambil atau memproses foto selfie. Coba lagi.");
        }
      } finally {
        setProcessing(false);
      }
    },
    [coords, address, userName]
  );

  const removePhoto = useCallback(() => {
    setPhoto(null);
    setPhotoPreview(null);
    setCameraFullscreen(true);
  }, []);

  const addItem = () => {
    setItems((prev) => [...prev, ""]);
  };

  const removeItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const updateItem = (index: number, value: string) => {
    setItems((prev) => prev.map((item, i) => (i === index ? value : item)));
  };

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) {
        setCameraFullscreen(true);
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange]
  );

  const handleSubmit = async () => {
    const validItems = items.filter((t) => t.trim().length > 0);
    if (!photo) return;
    setSubmitting(true);
    try {
      onSubmit(validItems, photo, coords);
      setItems([""]);
      removePhoto();
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  const locationLabel = coords
    ? address
      ? `${address} (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)})`
      : `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`
    : "Mengambil posisi GPS...";

  const isCameraFullscreen = cameraFullscreen && !photoPreview && !processing;

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        showCloseButton={!isCameraFullscreen}
        className={
          isCameraFullscreen
            ? "data-[side=right]:inset-0 data-[side=right]:w-full data-[side=right]:max-w-none sm:data-[side=right]:max-w-none h-dvh border-0 p-0 bg-black flex flex-col gap-0"
            : "data-[side=right]:w-full sm:data-[side=right]:max-w-md flex flex-col gap-0"
        }
      >
        {isCameraFullscreen ? (
          <PhotoPickerButton
            autoStart={open}
            fullscreen
            locationLabel={locationLabel}
            onCapture={handleCapture}
            onOpenForm={() => setCameraFullscreen(false)}
            onClose={() => handleOpenChange(false)}
            disabled={processing}
          />
        ) : (
          <>
            <SheetHeader>
          <SheetTitle className="flex items-center gap-2">
            <ListTodo className="h-5 w-5 text-tunet-green" />
            {COPY.attendance.todoFormTitle}
          </SheetTitle>
          <SheetDescription>
            {COPY.attendance.todoFormDescription}
          </SheetDescription>
        </SheetHeader>

        {/* Scrollable content area */}
        <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-2">
          {/* Selfie Photo Section */}
          <div>
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm font-medium text-tunet-text">
                {COPY.attendance.photoTitle}
              </span>
              <span className="text-[10px] text-tunet-ember">*</span>
            </div>

            {photoPreview ? (
              <div className="space-y-2">
                <div className="relative overflow-hidden rounded-lg border border-tunet-border bg-black">
                  <img
                    src={photoPreview}
                    alt={COPY.attendance.photoPreview}
                    className="w-full max-h-80 object-contain"
                  />
                  <button
                    type="button"
                    onClick={removePhoto}
                    aria-label="Hapus dan foto ulang"
                    className="absolute top-2 right-2 p-1.5 rounded-full bg-tunet-bg/85 text-tunet-text-muted hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={removePhoto}
                  disabled={processing}
                  className="w-full border-tunet-border text-tunet-text hover:bg-tunet-surface-hover"
                >
                  <RefreshCw className="mr-2 h-4 w-4" />
                  Foto Ulang Selfie
                </Button>
              </div>
            ) : processing ? (
              <div className="w-full h-44 flex flex-col items-center justify-center gap-2 border border-tunet-border rounded-lg bg-tunet-surface">
                <Loader2 className="h-6 w-6 animate-spin text-tunet-green" />
                <span className="text-sm text-tunet-text-muted">
                  Memproses foto &amp; watermark GPS Map...
                </span>
              </div>
            ) : (
              <PhotoPickerButton
                autoStart={open}
                locationLabel={locationLabel}
                onCapture={handleCapture}
                onRequestFullscreen={() => setCameraFullscreen(true)}
                disabled={processing}
              />
            )}

            <p className="mt-2 text-[11px] text-tunet-text-muted">
              Hanya kamera selfie langsung yang aktif (galeri dinonaktifkan) dengan watermark GPS Map otomatis.
            </p>
          </div>

          {/* Todo List Section */}
          <div className="mt-4 space-y-3 pb-4">
            <div className="flex items-center gap-2">
              <ListTodo className="h-4 w-4 text-tunet-green" />
              <span className="text-sm font-medium text-tunet-text">
                {COPY.attendance.todoListTitle}
              </span>
              <span className="text-[10px] text-tunet-text-muted">(opsional)</span>
            </div>

            {items.map((item, index) => (
              <div key={index} className="flex items-center gap-2">
                <span className="text-tunet-text-muted text-sm font-medium w-6 text-center">
                  {index + 1}.
                </span>
                <Input
                  value={item}
                  onChange={(e) => updateItem(index, e.target.value)}
                  placeholder={`${COPY.attendance.todoPlaceholder} ${index + 1}`}
                  className="flex-1"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (index === items.length - 1) addItem();
                    }
                  }}
                  disabled={submitting}
                />
                {items.length > 1 && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 text-tunet-text-muted hover:text-red-400"
                    onClick={() => removeItem(index)}
                    disabled={submitting}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </div>
            ))}

            <Button
              variant="outline"
              size="sm"
              className="mt-2 border-dashed border-tunet-border text-tunet-text-muted hover:text-tunet-green hover:border-tunet-green/40"
              onClick={addItem}
              disabled={submitting}
            >
              <Plus className="h-4 w-4 mr-1" />
              {COPY.attendance.todoAddItem}
            </Button>
          </div>
        </div>

        <SheetFooter>
          <Button
            variant="outline"
            onClick={() => handleOpenChange(false)}
            disabled={submitting}
          >
            {COPY.actions.cancel}
          </Button>
          <Button
            className="bg-tunet-green hover:bg-tunet-green/90 text-tunet-bg"
            onClick={handleSubmit}
            disabled={submitting || !photo}
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                {COPY.attendance.photoUploading}
              </>
            ) : (
              COPY.attendance.todoSubmit
            )}
          </Button>
        </SheetFooter>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
