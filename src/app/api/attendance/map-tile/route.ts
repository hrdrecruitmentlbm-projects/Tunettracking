import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/api-auth";

/**
 * GET /api/attendance/map-tile?z=16&x=52652&y=34124
 * Same-origin proxy for raster map tiles used on the attendance selfie GPS map watermark.
 * Avoids browser canvas CORS tainting while keeping map tiles fast and cacheable.
 */
export async function GET(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const z = Number(request.nextUrl.searchParams.get("z"));
  const x = Number(request.nextUrl.searchParams.get("x"));
  const y = Number(request.nextUrl.searchParams.get("y"));

  if (!Number.isInteger(z) || z < 10 || z > 18) {
    return NextResponse.json({ error: "Invalid zoom" }, { status: 400 });
  }

  const maxTile = 1 << z;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    x < 0 ||
    x >= maxTile ||
    y < 0 ||
    y >= maxTile
  ) {
    return NextResponse.json({ error: "Invalid tile coordinates" }, { status: 400 });
  }

  const providers = [
    `https://basemaps.cartocdn.com/rastertiles/voyager/${z}/${x}/${y}.png`,
    `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  ];

  for (const tileUrl of providers) {
    try {
      const res = await fetch(tileUrl, {
        headers: {
          "User-Agent": "TuTrack-Attendance/1.0",
        },
        signal: AbortSignal.timeout(4000),
      });

      if (!res.ok) continue;

      const bytes = await res.arrayBuffer();
      return new NextResponse(bytes, {
        status: 200,
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=86400",
        },
      });
    } catch {
      // Try next tile provider
    }
  }

  return NextResponse.json({ error: "Tile unavailable" }, { status: 502 });
}
