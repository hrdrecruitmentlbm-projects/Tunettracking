"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { Camera, Loader2, MapPin, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PhotoPickerButtonProps {
  /** Auto-activate front selfie camera when mounted */
  autoStart?: boolean;
  /** Live location info to display inside camera preview */
  locationLabel?: string;
  /** Triggered when a live selfie frame or fallback camera File is captured */
  onCapture: (source: HTMLVideoElement | File, mirrored?: boolean) => void;
  disabled?: boolean;
}

export function PhotoPickerButton({
  autoStart = false,
  locationLabel,
  onCapture,
  disabled,
}: PhotoPickerButtonProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraFallback, setCameraFallback] = useState(false);

  const releaseTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    releaseTracks();
    setCameraActive(false);
  }, [releaseTracks]);

  const startSelfieCamera = useCallback(
    async (isCancelled?: () => boolean) => {
      if (disabled) return;
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        if (!isCancelled?.()) {
          setCameraFallback(true);
        }
        return;
      }

      releaseTracks();
      setCameraActive(false);
      setStartingCamera(true);
      setCameraFallback(false);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "user" },
            width: { ideal: 1080 },
            height: { ideal: 1440 },
          },
          audio: false,
        });

        if (isCancelled?.()) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
          return;
        }

        streamRef.current = stream;
        setCameraActive(true);
        requestAnimationFrame(() => {
          if (videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
            void videoRef.current.play().catch(() => {});
          }
        });
      } catch {
        if (!isCancelled?.()) {
          setCameraFallback(true);
          releaseTracks();
          setCameraActive(false);
        }
      } finally {
        if (!isCancelled?.()) {
          setStartingCamera(false);
        }
      }
    },
    [disabled, releaseTracks]
  );

  useEffect(() => {
    let cancelled = false;
    if (autoStart) {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          void startSelfieCamera(() => cancelled);
        }
      });
    }
    return () => {
      cancelled = true;
      releaseTracks();
    };
  }, [autoStart, startSelfieCamera, releaseTracks]);

  const handleSnap = () => {
    if (!videoRef.current || disabled) return;
    const video = videoRef.current;
    if (video.readyState < 2) return;
    onCapture(video, true);
    stopStream();
  };

  const handleTriggerButton = () => {
    if (disabled) return;
    if (cameraFallback) {
      cameraInputRef.current?.click();
    } else {
      void startSelfieCamera();
    }
  };

  return (
    <div className="space-y-3">
      {cameraActive ? (
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-xl border border-tunet-border bg-black">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full max-h-80 object-cover -scale-x-100"
            />
            <div className="pointer-events-none absolute inset-x-2 bottom-2 rounded-lg border border-white/15 bg-slate-950/80 px-3 py-2 backdrop-blur-sm">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-tunet-green">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span>Watermark GPS Map otomatis</span>
              </div>
              {locationLabel && (
                <p className="mt-0.5 truncate text-[10px] text-slate-300">
                  {locationLabel}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              onClick={handleSnap}
              disabled={disabled}
              className="flex-1 min-h-11 bg-tunet-green text-white hover:bg-tunet-green-dark"
            >
              <Camera className="mr-2 h-4 w-4" />
              Ambil Foto Selfie
            </Button>
          </div>
        </div>
      ) : startingCamera ? (
        <div className="flex h-48 w-full flex-col items-center justify-center gap-2 rounded-xl border border-tunet-border bg-tunet-surface">
          <Loader2 className="h-6 w-6 animate-spin text-tunet-green" />
          <span className="text-xs text-tunet-text-muted">
            Membuka kamera selfie...
          </span>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleTriggerButton}
          disabled={disabled}
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-medium transition-all",
            "border border-tunet-green/40 bg-tunet-green/15 text-tunet-green",
            "hover:border-tunet-green/60 hover:bg-tunet-green/25",
            "disabled:cursor-not-allowed disabled:opacity-50"
          )}
        >
          {cameraFallback ? (
            <>
              <Camera className="h-4 w-4" />
              Buka Kamera Selfie
            </>
          ) : (
            <>
              <RefreshCw className="h-4 w-4" />
              Aktifkan Kamera Selfie
            </>
          )}
        </button>
      )}

      {/* Front camera capture only — no gallery upload allowed */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) onCapture(file, false);
          if (cameraInputRef.current) cameraInputRef.current.value = "";
        }}
      />
    </div>
  );
}
