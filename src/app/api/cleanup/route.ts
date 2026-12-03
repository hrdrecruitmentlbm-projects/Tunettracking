import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { getApiSession, requireRole } from "@/lib/api-auth";
import { supabase } from "@/lib/supabase";

const CLEANUP_SECRET = process.env.CLEANUP_SECRET || "";

function hasValidCleanupSecret(request: NextRequest): boolean {
  if (!CLEANUP_SECRET) return false;
  const provided = request.headers.get("x-cleanup-secret");
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(CLEANUP_SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAuthorizedCleanupCaller(request: NextRequest): boolean {
  if (hasValidCleanupSecret(request)) return true;
  const session = getApiSession(request);
  return requireRole(session, ["admin"]);
}

export async function POST(request: NextRequest) {
  if (!isAuthorizedCleanupCaller(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    // 1) Cleanup old location pings, visits, read notifications, expired uploads
    const { error } = await supabase.rpc("cleanup_old_location_data");

    if (error) {
      console.error("Cleanup error:", error);
      return NextResponse.json(
        { error: "Cleanup failed" },
        { status: 500 }
      );
    }

    // 2) Cleanup attendance records older than 60 days
    const { data: attendanceDeleted, error: attendanceError } = await supabase.rpc(
      "cleanup_old_attendance"
    );

    if (attendanceError) {
      console.error("Attendance cleanup error:", attendanceError);
    }

    // Get storage stats after cleanup
    const { data: stats } = await supabase.rpc("get_storage_stats");

    return NextResponse.json({
      ok: true,
      message: "Data retention cleanup completed",
      storageStats: stats,
      attendanceDeleted: attendanceDeleted ?? 0,
    });
  } catch (error) {
    console.error("Cleanup endpoint error:", error);
    return NextResponse.json(
      { error: "Internal error" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  if (!isAuthorizedCleanupCaller(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { data: stats, error } = await supabase.rpc("get_storage_stats");

    if (error) {
      console.error("Stats fetch error:", error);
      return NextResponse.json(
        { error: "Failed to fetch stats" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      storageStats: stats,
      retentionPolicy: "30 days",
    });
  } catch (error) {
    console.error("Stats endpoint error:", error);
    return NextResponse.json(
      { error: "Internal error" },
      { status: 500 }
    );
  }
}
