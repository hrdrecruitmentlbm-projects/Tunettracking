"use client";

import { useRef, useState, useEffect, useCallback } from "react";
import { AlertCircle, Camera, ListTodo, Loader2, MapPin, Maximize2, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface PhotoPickerButtonProps {
  /** Auto-activate front selfie camera when mounted */
  autoStart?: boolean;
  /** Render the selfie camera in 1 full screen layout */
  fullscreen?: boolean;
  /** Live location info to display inside camera preview */
  locationLabel?: string;
  /** Triggered when a live selfie frame or File from front camera is captured */
  onCapture: (source: HTMLVideoElement | File, mirrored?: boolean) => void;
  /** Request switching into fullscreen selfie camera */
  onRequestFullscreen?: () => void;
  /** Switch to To-Do form without closing dialog */
  onOpenForm?: () => void;
  /** Close dialog completely */
  onClose?: () => void;
  disabled?: boolean;
}

interface ImageCaptureLike {
  takePhoto(): Promise<Blob>;
}

type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike;

export function PhotoPickerButton({
  autoStart = false,
  fullscreen = false,
  locationLabel,
  onCapture,
  onRequestFullscreen,
  onOpenForm,
  onClose,
  disabled,
}: PhotoPickerButtonProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [streamReady, setStreamReady] = useState(false);
  const [previewStalled, setPreviewStalled] = useState(false);
  const [capturingSnap, setCapturingSnap] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);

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
      // Autoplay without user gesture may pause on some WebViews; handled on tap
    }
    if (video.readyState >= 2 && video.videoWidth > 0) {
      setStreamReady(true);
      setPreviewStalled(false);
    }
  }, []);

  const startSelfieCamera = useCallback(
    async (isCancelled?: () => boolean) => {
      if (disabled) return;
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        if (!isCancelled?.()) {
          setCameraError("Kamera depan tidak didukung oleh perangkat ini.");
        }
        return;
      }

      releaseTracks();
      setStreamReady(false);
      setPreviewStalled(false);
      setCameraActive(false);
      setStartingCamera(true);
      setCameraError(null);

      // Strictly target front selfie camera only (never rear/environment)
      const constraintCandidates: MediaStreamConstraints[] = [
        {
          video: {
            facingMode: { exact: "user" },
            width: { ideal: 1080 },
            height: { ideal: 1440 },
          },
          audio: false,
        },
        {
          video: {
            facingMode: { exact: "user" },
            width: { ideal: 720 },
            height: { ideal: 960 },
          },
          audio: false,
        },
        {
          video: { facingMode: { exact: "user" } },
          audio: false,
        },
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
      ];

      try {
        const devices = await navigator.mediaDevices.enumerateDevices?.();
        const frontDevice = devices?.find(
          (d) =>
            d.kind === "videoinput" &&
            /front|depan|selfie|user|facing front/i.test(d.label)
        );
        if (frontDevice?.deviceId) {
          constraintCandidates.splice(3, 0, {
            video: {
              deviceId: { exact: frontDevice.deviceId },
              width: { ideal: 720 },
              height: { ideal: 960 },
            },
            audio: false,
          });
        }
      } catch {
        // Ignore enumerateDevices failures
      }

      let stream: MediaStream | null = null;
      let rejectedPermission = false;

      for (const constraints of constraintCandidates) {
        try {
          const candidate = await navigator.mediaDevices.getUserMedia(constraints);
          const track = candidate.getVideoTracks()[0];
          const facing = track?.getSettings?.().facingMode;
          if (facing === "environment") {
            for (const t of candidate.getTracks()) {
              t.stop();
            }
            continue;
          }
          stream = candidate;
          break;
        } catch (err) {
          if (err instanceof DOMException && err.name === "NotAllowedError") {
            rejectedPermission = true;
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
        setCameraError(
          rejectedPermission
            ? "Izin kamera ditolak. Aktifkan izin kamera untuk selfie absensi."
            : "Kamera depan (selfie) tidak ditemukan atau sedang dipakai aplikasi lain."
        );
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
    if (!fullscreen && onRequestFullscreen) {
      onRequestFullscreen();
    }
  };

  const handleSnap = async () => {
    if (disabled || capturingSnap) return;
    const video = videoRef.current;
    const stream = streamRef.current;

    if (!video || !stream) {
      void startSelfieCamera();
      return;
    }

    setCapturingSnap(true);
    setCameraError(null);

    try {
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
          // Fall through to retry message
        }
      }

      setCameraError("Kamera depan belum merespons. Silakan ketuk Muat Ulang Kamera.");
    } finally {
      setCapturingSnap(false);
    }
  };

  if (fullscreen) {
    return (
      <div className="relative flex h-full w-full flex-1 flex-col overflow-hidden bg-black">
        {/* Top bar */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/40 to-transparent px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4">
          <div className="flex items-center gap-2 rounded-lg bg-black/50 px-3 py-1.5 backdrop-blur-sm">
            <Camera className="h-4 w-4 text-tunet-green" />
            <span className="text-xs font-semibold text-white">
              Foto Selfie Absensi
            </span>
          </div>

          <div className="flex items-center gap-2">
            {onOpenForm && (
              <button
                type="button"
                onClick={onOpenForm}
                disabled={disabled || capturingSnap}
                className="flex items-center gap-1.5 rounded-lg border border-white/20 bg-black/55 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm hover:bg-black/75"
              >
                <ListTodo className="h-3.5 w-3.5 text-tunet-green" />
                Isi Tugas
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                disabled={disabled || capturingSnap}
                aria-label="Tutup kamera"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/20 bg-black/55 text-white backdrop-blur-sm hover:bg-black/75"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Full-screen camera canvas */}
        <div
          onClick={handleVideoTap}
          className="relative flex-1 w-full h-full overflow-hidden bg-black"
        >
          {cameraActive ? (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                controls={false}
                disablePictureInPicture
                className={cn(
                  "h-full w-full object-cover -scale-x-100 transition-opacity duration-200",
                  streamReady ? "opacity-100" : "opacity-0"
                )}
              />
              {!streamReady && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-950 px-6 text-center">
                  {previewStalled ? (
                    <>
                      <AlertCircle className="h-7 w-7 text-amber-400" />
                      <p className="text-sm font-medium text-white">
                        Pratinjau kamera depan belum tampil
                      </p>
                      <p className="text-xs text-slate-300">
                        Ketuk layar untuk memutar ulang kamera selfie.
                      </p>
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-7 w-7 animate-spin text-tunet-green" />
                      <span className="text-sm text-slate-300">
                        Menyiapkan kamera selfie...
                      </span>
                    </>
                  )}
                </div>
              )}
            </>
          ) : startingCamera ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-slate-950">
              <Loader2 className="h-7 w-7 animate-spin text-tunet-green" />
              <span className="text-sm text-slate-300">
                Membuka kamera selfie...
              </span>
            </div>
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-slate-950 px-6 text-center">
              <AlertCircle className="h-8 w-8 text-amber-400" />
              <p className="text-sm text-slate-200">
                {cameraError || "Kamera selfie belum aktif."}
              </p>
              <Button
                type="button"
                onClick={() => void startSelfieCamera()}
                disabled={disabled}
                className="bg-tunet-green text-white hover:bg-tunet-green-dark"
              >
                <RefreshCw className="mr-2 h-4 w-4" />
                Aktifkan Kamera Selfie
              </Button>
            </div>
          )}
        </div>

        {/* Bottom GPS watermark & shutter */}
        <div className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-3 bg-gradient-to-t from-black/90 via-black/65 to-transparent px-4 pt-8 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <div className="rounded-xl border border-white/15 bg-slate-950/80 px-3.5 py-2.5 backdrop-blur-sm">
            <div className="flex items-center gap-1.5 text-xs font-medium text-tunet-green">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span>Watermark GPS Map otomatis</span>
            </div>
            {locationLabel && (
              <p className="mt-0.5 truncate text-[11px] text-slate-300">
                {locationLabel}
              </p>
            )}
          </div>

          {cameraError && cameraActive && (
            <p className="text-center text-xs text-amber-400">{cameraError}</p>
          )}

          {cameraActive && (
            <div className="flex flex-col gap-2">
              <Button
                type="button"
                onClick={handleSnap}
                disabled={disabled || capturingSnap}
                className="w-full min-h-12 text-base font-semibold bg-tunet-green text-white hover:bg-tunet-green-dark shadow-lg"
              >
                {capturingSnap ? (
                  <>
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    Mengambil Foto...
                  </>
                ) : (
                  <>
                    <Camera className="mr-2 h-5 w-5" />
                    Ambil Foto Selfie
                  </>
                )}
              </Button>

              {previewStalled && (
                <button
                  type="button"
                  onClick={() => void startSelfieCamera()}
                  disabled={disabled || capturingSnap}
                  className="flex w-full items-center justify-center gap-1.5 py-1 text-xs text-slate-300 hover:text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Muat ulang kamera selfie
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {cameraActive ? (
        <div className="space-y-2.5">
          <div
            onClick={handleVideoTap}
            className="relative min-h-[240px] overflow-hidden rounded-xl border border-tunet-border bg-black cursor-pointer"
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

            {onRequestFullscreen && streamReady && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestFullscreen();
                }}
                className="absolute top-2 right-2 flex items-center gap-1 rounded-lg border border-white/20 bg-black/65 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm"
              >
                <Maximize2 className="h-3 w-3" />
                Layar Penuh
              </button>
            )}

            {!streamReady && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-tunet-surface/95 px-4 text-center">
                {previewStalled ? (
                  <>
                    <AlertCircle className="h-6 w-6 text-amber-400" />
                    <p className="text-xs text-tunet-text">
                      Pratinjau kamera depan belum tampil
                    </p>
                    <p className="text-[11px] text-tunet-text-muted">
                      Ketuk di sini untuk memutar ulang kamera selfie.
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

          <Button
            type="button"
            onClick={handleSnap}
            disabled={disabled || capturingSnap}
            className="w-full min-h-11 bg-tunet-green text-white hover:bg-tunet-green-dark"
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

          {previewStalled && (
            <button
              type="button"
              onClick={() => void startSelfieCamera()}
              disabled={disabled || capturingSnap}
              className="flex w-full items-center justify-center gap-1.5 py-1 text-xs text-tunet-text-muted hover:text-tunet-text"
            >
              <RefreshCw className="h-3 w-3" />
              Muat ulang kamera selfie
            </button>
          )}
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
          onClick={() => {
            if (onRequestFullscreen) {
              onRequestFullscreen();
            } else {
              void startSelfieCamera();
            }
          }}
          disabled={disabled}
          className={cn(
            "flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-medium transition-all",
            "border border-tunet-green/40 bg-tunet-green/15 text-tunet-green",
            "hover:border-tunet-green/60 hover:bg-tunet-green/25",
            "disabled:cursor-not-allowed disabled:opacity-50"
          )}
        >
          <Camera className="h-4 w-4" />
          Buka Kamera Selfie (Layar Penuh)
        </button>
      )}

      {cameraError && (
        <p className="text-[11px] text-amber-400">{cameraError}</p>
      )}
    </div>
  );
}
