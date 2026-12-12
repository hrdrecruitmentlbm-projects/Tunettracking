"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { AlertCircle, Camera, Loader2, MapPin, RefreshCw, Smartphone } from "lucide-react";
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

interface ImageCaptureLike {
  takePhoto(): Promise<Blob>;
}

type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike;

export function PhotoPickerButton({
  autoStart = false,
  locationLabel,
  onCapture,
  disabled,
}: PhotoPickerButtonProps) {
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const [previewStalled, setPreviewStalled] = useState(false);
  const [capturingSnap, setCapturingSnap] = useState(false);
  const [cameraFallback, setCameraFallback] = useState(false);
  const [cameraHint, setCameraHint] = useState<string | null>(null);

  const releaseTracks = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    releaseTracks();
    setStreamReady(false);
    setPreviewStalled(false);
    setCameraActive(false);
  }, [releaseTracks]);

  const attachAndPlayStream = useCallback(async (video: HTMLVideoElement, stream: MediaStream) => {
    // Set muted/playsInline DOM properties explicitly before srcObject/play (React muted attr can lag on Android WebView)
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.autoplay = true;
    if (video.srcObject !== stream) {
      video.srcObject = stream;
    }
    try {
      await video.play();
    } catch {
      // Autoplay without user gesture may pause on some WebViews; handled on tap / fallback
    }
    if (video.readyState >= 2 && video.videoWidth > 0) {
      setStreamReady(true);
      setPreviewStalled(false);
    }
  }, []);

  const openNativeCameraInput = useCallback(() => {
    if (disabled) return;
    // Release WebView camera lock before launching Android native camera intent
    stopStream();
    setCameraFallback(true);
    setTimeout(() => {
      cameraInputRef.current?.click();
    }, 60);
  }, [disabled, stopStream]);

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
      setStreamReady(false);
      setPreviewStalled(false);
      setCameraActive(false);
      setStartingCamera(true);
      setCameraFallback(false);
      setCameraHint(null);

      const constraintCandidates: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { ideal: "user" },
            width: { ideal: 720 },
            height: { ideal: 960 },
          },
          audio: false,
        },
        {
          video: { facingMode: "user" },
          audio: false,
        },
        {
          video: true,
          audio: false,
        },
      ];

      let stream: MediaStream | null = null;
      for (const constraints of constraintCandidates) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (err) {
          if (err instanceof DOMException && err.name === "NotAllowedError") {
            break;
          }
        }
      }

      if (isCancelled?.()) {
        if (stream) {
          for (const track of stream.getTracks()) {
            track.stop();
          }
        }
        return;
      }

      if (!stream) {
        setCameraFallback(true);
        setCameraHint("Kamera langsung belum tersedia. Gunakan Kamera HP di bawah.");
        releaseTracks();
        setCameraActive(false);
        setStartingCamera(false);
        return;
      }

      streamRef.current = stream;
      setCameraActive(true);
      setStartingCamera(false);
    },
    [disabled, releaseTracks]
  );

  // Attach stream once <video> mounts into the DOM
  useEffect(() => {
    if (!cameraActive) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (!video || !stream) return;

    let cancelled = false;
    void attachAndPlayStream(video, stream);

    const markReadyIfDecoded = () => {
      if (cancelled) return;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        setStreamReady(true);
        setPreviewStalled(false);
      }
    };

    video.addEventListener("loadedmetadata", markReadyIfDecoded);
    video.addEventListener("canplay", markReadyIfDecoded);
    video.addEventListener("playing", markReadyIfDecoded);
    video.addEventListener("resize", markReadyIfDecoded);

    const stallTimer = window.setTimeout(() => {
      if (!cancelled && !(video.readyState >= 2 && video.videoWidth > 0)) {
        setPreviewStalled(true);
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearTimeout(stallTimer);
      video.removeEventListener("loadedmetadata", markReadyIfDecoded);
      video.removeEventListener("canplay", markReadyIfDecoded);
      video.removeEventListener("playing", markReadyIfDecoded);
      video.removeEventListener("resize", markReadyIfDecoded);
    };
  }, [cameraActive, attachAndPlayStream]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled) return;
      if (autoStart) {
        void startSelfieCamera(() => cancelled);
      } else {
        stopStream();
      }
    });
    return () => {
      cancelled = true;
      releaseTracks();
    };
  }, [autoStart, startSelfieCamera, stopStream, releaseTracks]);

  const handleVideoTap = () => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream) {
      void attachAndPlayStream(video, stream);
    }
  };

  const handleSnap = async () => {
    if (disabled || capturingSnap) return;
    const video = videoRef.current;
    const stream = streamRef.current;

    if (!video || !stream) {
      openNativeCameraInput();
      return;
    }

    setCapturingSnap(true);
    setCameraHint(null);

    try {
      // If video isn't ready yet, retry play inside user tap gesture and wait briefly
      if (video.paused || video.readyState < 2 || video.videoWidth === 0) {
        await attachAndPlayStream(video, stream);
        if (video.readyState < 2 || video.videoWidth === 0) {
          await new Promise<void>((resolve) => {
            const startedAt = Date.now();
            const poll = () => {
              if (
                (video.readyState >= 2 && video.videoWidth > 0) ||
                Date.now() - startedAt >= 800
              ) {
                resolve();
                return;
              }
              requestAnimationFrame(poll);
            };
            poll();
          });
        }
      }

      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        onCapture(video, true);
        stopStream();
        return;
      }

      // Fallback 1: Try ImageCapture directly from active camera track
      const track = stream.getVideoTracks()[0];
      const ImageCaptureCtor = (
        window as unknown as { ImageCapture?: ImageCaptureConstructor }
      ).ImageCapture;

      if (track && track.readyState === "live" && ImageCaptureCtor) {
        try {
          const ic = new ImageCaptureCtor(track);
          const blob = await ic.takePhoto();
          if (blob && blob.size > 0) {
            const file = new File([blob], `selfie-${Date.now()}.jpg`, {
              type: blob.type || "image/jpeg",
              lastModified: Date.now(),
            });
            onCapture(file, false);
            stopStream();
            return;
          }
        } catch {
          // Proceed to native camera fallback
        }
      }

      // Fallback 2: Switch seamlessly to native camera capture (capture="user")
      setCameraHint(
        "Pratinjau kamera langsung tidak merespons. Membuka Kamera HP..."
      );
      openNativeCameraInput();
    } finally {
      setCapturingSnap(false);
    }
  };

  const handleTriggerButton = () => {
    if (disabled) return;
    if (cameraFallback) {
      openNativeCameraInput();
    } else {
      void startSelfieCamera();
    }
  };

  return (
    <div className="space-y-3">
      {cameraActive ? (
        <div className="space-y-2.5">
          <div
            onClick={handleVideoTap}
            className="relative min-h-[240px] overflow-hidden rounded-xl border border-tunet-border bg-black"
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              controls={false}
              disablePictureInPicture
              className={cn(
                "w-full min-h-[240px] max-h-80 object-cover -scale-x-100 transition-opacity duration-200",
                streamReady ? "opacity-100" : "opacity-0"
              )}
            />

            {!streamReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-tunet-surface/95 px-4 text-center">
                {previewStalled ? (
                  <>
                    <AlertCircle className="h-6 w-6 text-amber-400" />
                    <p className="text-xs text-tunet-text">
                      Pratinjau kamera lambat atau diblokir perangkat
                    </p>
                    <p className="text-[11px] text-tunet-text-muted">
                      Ketuk di sini untuk memutar ulang, atau gunakan tombol Kamera HP di bawah.
                    </p>
                  </>
                ) : (
                  <>
                    <Loader2 className="h-6 w-6 animate-spin text-tunet-green" />
                    <span className="text-xs text-tunet-text-muted">
                      Menyiapkan kamera selfie...
                    </span>
                  </>
                )}
              </div>
            )}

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
              disabled={disabled || capturingSnap}
              className="flex-1 min-h-11 bg-tunet-green text-white hover:bg-tunet-green-dark"
            >
              {capturingSnap ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Mengambil Foto...
                </>
              ) : (
                <>
                  <Camera className="mr-2 h-4 w-4" />
                  Ambil Foto Selfie
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={openNativeCameraInput}
              disabled={disabled || capturingSnap}
              title="Buka aplikasi kamera HP"
              className="min-h-11 border-tunet-border text-tunet-text hover:bg-tunet-surface-hover"
            >
              <Smartphone className="mr-1.5 h-4 w-4 text-tunet-green" />
              Kamera HP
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
        <div className="space-y-2">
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
                Buka Kamera Selfie (HP)
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" />
                Aktifkan Kamera Selfie
              </>
            )}
          </button>

          {cameraFallback && (
            <button
              type="button"
              onClick={() => void startSelfieCamera()}
              disabled={disabled}
              className="flex w-full items-center justify-center gap-1.5 py-1 text-xs text-tunet-text-muted hover:text-tunet-text"
            >
              <RefreshCw className="h-3 w-3" />
              Coba lagi kamera langsung
            </button>
          )}
        </div>
      )}

      {cameraHint && (
        <p className="text-[11px] text-amber-400">{cameraHint}</p>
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
