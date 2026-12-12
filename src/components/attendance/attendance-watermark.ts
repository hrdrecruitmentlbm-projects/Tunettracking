"use client";

export interface WatermarkOptions {
  lat: number | null;
  lng: number | null;
  address?: string | null;
  userName?: string | null;
  mirrored?: boolean;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let current = "";

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word);
        current = "";
      }
      if (lines.length === maxLines) {
        // Add ellipsis to the last allowed line if more words remain
        let last = lines[maxLines - 1];
        while (last.length > 3 && ctx.measureText(`${last}…`).width > maxWidth) {
          last = last.slice(0, -1);
        }
        lines[maxLines - 1] = `${last}…`;
        return lines;
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function loadImageWithTimeout(src: string, timeoutMs = 2500): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    let settled = false;

    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    img.onload = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      }
    };
    img.onerror = () => {
      if (!settled) {
        settled = true;
        window.clearTimeout(timer);
        resolve(null);
      }
    };
    img.src = src;
  });
}

async function drawMiniMap(
  ctx: CanvasRenderingContext2D,
  mapX: number,
  mapY: number,
  mapSize: number,
  lat: number | null,
  lng: number | null,
  scale: number
) {
  const radius = Math.round(10 * scale);
  ctx.save();
  drawRoundedRect(ctx, mapX, mapY, mapSize, mapSize, radius);
  ctx.clip();

  // Base background
  ctx.fillStyle = "#16202E";
  ctx.fillRect(mapX, mapY, mapSize, mapSize);

  let drewTile = false;

  if (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    const z = 16;
    const n = Math.pow(2, z);
    const exactX = ((lng + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const exactY =
      ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) *
      n;

    const baseTx = Math.floor(exactX);
    const baseTy = Math.floor(exactY);
    const fx = exactX - baseTx;
    const fy = exactY - baseTy;

    const xOffsets = fx < 0.5 ? [-1, 0] : [0, 1];
    const yOffsets = fy < 0.5 ? [-1, 0] : [0, 1];
    const tileScale = Math.max(0.65, (mapSize / 160) * 0.78);
    const tileDrawSize = 256 * tileScale;

    const jobs: Array<{
      tx: number;
      ty: number;
      drawX: number;
      drawY: number;
      promise: Promise<HTMLImageElement | null>;
    }> = [];

    for (const dx of xOffsets) {
      for (const dy of yOffsets) {
        const rawTx = baseTx + dx;
        const wrappedTx = ((rawTx % n) + n) % n;
        const clampedTy = Math.max(0, Math.min(n - 1, baseTy + dy));
        const drawX =
          mapX + mapSize / 2 + (rawTx - exactX) * tileDrawSize;
        const drawY =
          mapY + mapSize / 2 + (baseTy + dy - exactY) * tileDrawSize;
        jobs.push({
          tx: wrappedTx,
          ty: clampedTy,
          drawX,
          drawY,
          promise: loadImageWithTimeout(
            `/api/attendance/map-tile?z=${z}&x=${wrappedTx}&y=${clampedTy}`
          ),
        });
      }
    }

    const loaded = await Promise.all(jobs.map((j) => j.promise));
    for (let i = 0; i < jobs.length; i++) {
      const img = loaded[i];
      if (img) {
        ctx.drawImage(
          img,
          jobs[i].drawX,
          jobs[i].drawY,
          tileDrawSize + 0.5,
          tileDrawSize + 0.5
        );
        drewTile = true;
      }
    }
  }

  // Fallback stylized map grid when offline or no GPS coordinates
  if (!drewTile) {
    ctx.strokeStyle = "rgba(148, 163, 184, 0.22)";
    ctx.lineWidth = Math.max(1, scale);
    const step = mapSize / 4;
    for (let k = 1; k < 4; k++) {
      ctx.beginPath();
      ctx.moveTo(mapX + step * k, mapY);
      ctx.lineTo(mapX + step * k, mapY + mapSize);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(mapX, mapY + step * k);
      ctx.lineTo(mapX + mapSize, mapY + step * k);
      ctx.stroke();
    }
  }

  // Accuracy circle & Google Maps style pin at center
  const cx = mapX + mapSize / 2;
  const cy = mapY + mapSize / 2;
  const pinR = Math.round(7.5 * scale);

  ctx.fillStyle = "rgba(234, 67, 53, 0.22)";
  ctx.beginPath();
  ctx.arc(cx, cy, pinR * 1.9, 0, Math.PI * 2);
  ctx.fill();

  // Pin shadow
  ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
  ctx.beginPath();
  ctx.ellipse(cx, cy + 2 * scale, pinR * 0.6, pinR * 0.28, 0, 0, Math.PI * 2);
  ctx.fill();

  // Pin teardrop body
  const tipY = cy;
  const headY = cy - pinR * 1.6;
  ctx.fillStyle = "#EA4335";
  ctx.beginPath();
  ctx.arc(cx, headY, pinR, Math.PI * 0.15, Math.PI * 0.85, true);
  ctx.lineTo(cx, tipY);
  ctx.closePath();
  ctx.fill();

  // Pin white inner circle
  ctx.fillStyle = "#FFFFFF";
  ctx.beginPath();
  ctx.arc(cx, headY, pinR * 0.42, 0, Math.PI * 2);
  ctx.fill();

  // Bottom mini-map badge
  const pillW = Math.round(52 * scale);
  const pillH = Math.round(15 * scale);
  const pillX = mapX + Math.round(5 * scale);
  const pillY = mapY + mapSize - pillH - Math.round(5 * scale);
  ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
  drawRoundedRect(ctx, pillX, pillY, pillW, pillH, Math.round(4 * scale));
  ctx.fill();

  ctx.fillStyle = "#F8FAFC";
  ctx.font = `600 ${Math.round(8.5 * scale)}px sans-serif`;
  ctx.textBaseline = "middle";
  ctx.fillText("GPS Map", pillX + Math.round(6 * scale), pillY + pillH / 2);

  ctx.restore();

  // Border around mini-map
  ctx.save();
  drawRoundedRect(ctx, mapX, mapY, mapSize, mapSize, radius);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
  ctx.lineWidth = Math.max(1, 1.2 * scale);
  ctx.stroke();
  ctx.restore();
}

async function applyWatermarkToCanvas(
  canvas: HTMLCanvasElement,
  options: WatermarkOptions
): Promise<{ preview: string; file: File }> {
  const ctx = canvas.getContext("2d")!;
  const scale = canvas.width / 800;

  const margin = Math.round(18 * scale);
  const pad = Math.round(12 * scale);
  const mapSize = Math.round(114 * scale);
  const cardW = canvas.width - margin * 2;
  const cardH = mapSize + pad * 2;
  const cardX = margin;
  const cardY = canvas.height - margin - cardH;
  const cardRadius = Math.round(14 * scale);

  // Dark frosted backdrop card
  ctx.save();
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius);
  ctx.fillStyle = "rgba(10, 15, 24, 0.84)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.18)";
  ctx.lineWidth = Math.max(1, 1.2 * scale);
  ctx.stroke();
  ctx.restore();

  // Left mini-map
  const mapX = cardX + pad;
  const mapY = cardY + pad;
  await drawMiniMap(
    ctx,
    mapX,
    mapY,
    mapSize,
    options.lat,
    options.lng,
    scale
  );

  // Right info text
  const textX = mapX + mapSize + Math.round(14 * scale);
  const textMaxW = cardX + cardW - pad - textX;

  ctx.save();
  ctx.textBaseline = "top";

  // Header line
  const titleFontSize = Math.round(11.5 * scale);
  ctx.font = `700 ${titleFontSize}px sans-serif`;
  ctx.fillStyle = "#34D399";
  const headerLabel = options.userName
    ? `TUTRACK · ${options.userName.toUpperCase()}`
    : "TUTRACK · GPS MAP ABSENSI";
  const headerLine =
    wrapTextLines(ctx, headerLabel, textMaxW, 1)[0] ?? headerLabel;
  ctx.fillText(headerLine, textX, mapY + Math.round(2 * scale));

  // Address lines (up to 2 lines)
  const addrFontSize = Math.round(14 * scale);
  ctx.font = `600 ${addrFontSize}px sans-serif`;
  ctx.fillStyle = "#F8FAFC";
  const hasCoords =
    typeof options.lat === "number" &&
    typeof options.lng === "number" &&
    Number.isFinite(options.lat) &&
    Number.isFinite(options.lng);
  const addressText =
    options.address?.trim() ||
    (hasCoords
      ? "Lokasi GPS Terverifikasi"
      : "Koordinat GPS tidak tersedia");
  const addrLines = wrapTextLines(ctx, addressText, textMaxW, 2);
  const addrStartY = mapY + Math.round(22 * scale);
  const addrLineHeight = Math.round(18 * scale);
  addrLines.forEach((line, idx) => {
    ctx.fillText(line, textX, addrStartY + idx * addrLineHeight);
  });

  // Coordinates line
  const metaFontSize = Math.round(11.5 * scale);
  ctx.font = `500 ${metaFontSize}px monospace`;
  ctx.fillStyle = "#94A3B8";
  const coordText = hasCoords
    ? `Lat ${options.lat!.toFixed(6)} · Lng ${options.lng!.toFixed(6)}`
    : "Lat — · Lng —";
  ctx.fillText(coordText, textX, mapY + mapSize - Math.round(34 * scale));

  // Date & Time WIB
  const now = new Date();
  const datePart = new Intl.DateTimeFormat("id-ID", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(now);
  const timePart = new Intl.DateTimeFormat("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
    timeZone: "Asia/Jakarta",
  })
    .format(now)
    .replace(/\./g, ":");

  ctx.font = `500 ${Math.round(12 * scale)}px sans-serif`;
  ctx.fillStyle = "#E2E8F0";
  ctx.fillText(
    `${datePart} · ${timePart} WIB`,
    textX,
    mapY + mapSize - Math.round(15 * scale)
  );
  ctx.restore();

  const preview = canvas.toDataURL("image/jpeg", 0.78);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error("Gagal mengonversi gambar"));
      },
      "image/jpeg",
      0.84
    );
  });

  const file = new File([blob], `absen-${Date.now()}.jpg`, {
    type: "image/jpeg",
    lastModified: Date.now(),
  });

  return { preview, file };
}

export async function captureVideoWithWatermark(
  video: HTMLVideoElement,
  options: WatermarkOptions
): Promise<{ preview: string; file: File }> {
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error("Frame kamera belum siap");
  }
  const srcW = video.videoWidth;
  const srcH = video.videoHeight;
  const targetW = Math.max(720, Math.min(1024, srcW));
  const targetH = Math.round((srcH / srcW) * targetW);

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d")!;

  if (options.mirrored) {
    ctx.save();
    ctx.translate(targetW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, targetW, targetH);
    ctx.restore();
  } else {
    ctx.drawImage(video, 0, 0, targetW, targetH);
  }

  return applyWatermarkToCanvas(canvas, options);
}

function loadFileViaImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Gagal memuat file foto"));
    };
    img.src = url;
  });
}

export async function processFileWithWatermark(
  file: File,
  options: WatermarkOptions
): Promise<{ preview: string; file: File }> {
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;

  if (typeof createImageBitmap === "function") {
    try {
      bitmap = await createImageBitmap(file, {
        resizeWidth: 960,
        resizeQuality: "medium",
        imageOrientation: "from-image",
      });
    } catch {
      try {
        bitmap = await createImageBitmap(file);
      } catch {
        bitmap = null;
      }
    }
  }

  if (bitmap) {
    try {
      const clampedW = Math.min(960, Math.max(720, bitmap.width));
      const targetW = clampedW;
      const targetH = Math.round((bitmap.height / bitmap.width) * targetW);

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bitmap, 0, 0, targetW, targetH);
      return await applyWatermarkToCanvas(canvas, options);
    } finally {
      bitmap.close();
    }
  }

  imgEl = await loadFileViaImageElement(file);
  const srcW = imgEl.naturalWidth || imgEl.width || 720;
  const srcH = imgEl.naturalHeight || imgEl.height || 960;
  const targetW = Math.min(960, Math.max(720, srcW));
  const targetH = Math.round((srcH / srcW) * targetW);

  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(imgEl, 0, 0, targetW, targetH);

  return applyWatermarkToCanvas(canvas, options);
}
