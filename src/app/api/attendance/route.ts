import { NextRequest, NextResponse } from "next/server";
import { getApiSession, requireRole } from "@/lib/api-auth";
import {
  getJakartaClock,
  getTodayAttendance,
  getAttendanceHistoryGrouped,
  getAttendanceStats,
  recordAttendance,
} from "@/lib/db-attendance";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { uploadAttendanceToStorage } from "@/lib/storage";
import { AttendanceSource, AttendanceType } from "@/types";

function isAttendanceType(v: unknown): v is AttendanceType {
  return v === "berangkat" || v === "pulang" || v === "izin";
}

function isAttendanceSource(v: unknown): v is AttendanceSource {
  return v === "apk" || v === "web";
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PHOTO_SIZE = 5 * 1024 * 1024; // 5MB
const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic"];
const MAX_NOTES_LENGTH = 500;

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_RE.test(dateStr)) return false;
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * POST /api/attendance
 * Record a Berangkat, Pulang, or Izin entry.
 * Supports FormData (berangkat with photo) and JSON (pulang / izin).
 * Leaders ('admin' | 'noc') can record 'izin' on behalf of an employee.
 */
export async function POST(request: NextRequest) {
  try {
    const session = getApiSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const contentType = request.headers.get("content-type") || "";
    const webViewPkg = request.headers.get("x-requested-with");
    let type: AttendanceType;
    let location_lat: number | null = null;
    let location_lng: number | null = null;
    let notes: string | null = null;
    let todos: string[] | undefined;
    let photoFile: File | null = null;
    let targetUserId: string | null = null;
    let attendanceDateOverride: string | null = null;
    let source: AttendanceSource =
      webViewPkg === "id.tunet.tutrack" ? "apk" : "web";

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      const payloadStr = formData.get("payload") as string | null;
      if (!payloadStr) {
        return NextResponse.json({ error: "Missing payload" }, { status: 400 });
      }

      const payload = JSON.parse(payloadStr);
      type = payload.type;
      location_lat = typeof payload.location_lat === "number" ? payload.location_lat : null;
      location_lng = typeof payload.location_lng === "number" ? payload.location_lng : null;
      notes = typeof payload.notes === "string" ? payload.notes : null;
      targetUserId =
        typeof payload.target_user_id === "string" ? payload.target_user_id.trim() : null;
      attendanceDateOverride =
        typeof payload.attendance_date === "string" ? payload.attendance_date.trim() : null;
      if (isAttendanceSource(payload.source)) {
        source = payload.source;
      }
      todos = Array.isArray(payload.todos)
        ? payload.todos.filter((t: unknown) => typeof t === "string" && t.trim().length > 0)
        : undefined;

      photoFile = formData.get("photo") as File | null;
    } else {
      const body = await request.json();
      type = body.type;
      location_lat = typeof body.location_lat === "number" ? body.location_lat : null;
      location_lng = typeof body.location_lng === "number" ? body.location_lng : null;
      notes = typeof body.notes === "string" ? body.notes : null;
      targetUserId =
        typeof body.target_user_id === "string" ? body.target_user_id.trim() : null;
      attendanceDateOverride =
        typeof body.attendance_date === "string" ? body.attendance_date.trim() : null;
      if (isAttendanceSource(body.source)) {
        source = body.source;
      }
      todos = Array.isArray(body.todos)
        ? body.todos.filter((t: unknown) => typeof t === "string" && t.trim().length > 0)
        : undefined;
    }

    if (!isAttendanceType(type)) {
      return NextResponse.json(
        { error: "Tipe absensi harus 'berangkat', 'pulang', atau 'izin'" },
        { status: 400 }
      );
    }

    const cleanNotes = notes ? notes.trim() : null;
    if (cleanNotes && cleanNotes.length > MAX_NOTES_LENGTH) {
      return NextResponse.json(
        { error: `Keterangan maksimal ${MAX_NOTES_LENGTH} karakter` },
        { status: 400 }
      );
    }

    const isLeader = requireRole(session, ["admin", "noc"]);
    let resolvedUserId = session.userId;
    let recordedBy: string | null = null;

    if (targetUserId && targetUserId !== session.userId) {
      if (type !== "izin" || !isLeader) {
        return NextResponse.json(
          { error: "Hanya admin atau leader (NOC) yang dapat mencatat izin untuk karyawan lain" },
          { status: 403 }
        );
      }
      if (!UUID_RE.test(targetUserId)) {
        return NextResponse.json({ error: "ID karyawan tidak valid" }, { status: 400 });
      }
      const { data: targetUser, error: userErr } = await supabaseAdmin
        .from("users")
        .select("id, is_active")
        .eq("id", targetUserId)
        .eq("is_active", true)
        .maybeSingle();

      if (userErr || !targetUser) {
        return NextResponse.json(
          { error: "Karyawan tidak ditemukan atau sudah tidak aktif" },
          { status: 404 }
        );
      }
      resolvedUserId = targetUser.id;
      recordedBy = session.userId;
    }

    const todayWib = getJakartaClock().date;
    let resolvedDate: string | null = null;
    if (attendanceDateOverride) {
      if (!isValidCalendarDate(attendanceDateOverride)) {
        return NextResponse.json({ error: "Format tanggal tidak valid" }, { status: 400 });
      }
      if (attendanceDateOverride !== todayWib && (!isLeader || type !== "izin")) {
        return NextResponse.json(
          { error: "Hanya leader yang dapat mencatat izin untuk tanggal lain" },
          { status: 403 }
        );
      }
      if (attendanceDateOverride > todayWib) {
        return NextResponse.json(
          { error: "Tanggal izin tidak boleh di masa depan" },
          { status: 400 }
        );
      }
      resolvedDate = attendanceDateOverride;
    }

    // Izin requires reason/alasan, does not require photo or GPS
    if (type === "izin") {
      if (!cleanNotes || cleanNotes.length < 3) {
        return NextResponse.json(
          { error: "Alasan izin wajib diisi minimal 3 karakter" },
          { status: 400 }
        );
      }
    }

    // Photo is mandatory for berangkat
    if (type === "berangkat" && !photoFile) {
      return NextResponse.json(
        { error: "Foto wajib diunggah saat absen berangkat" },
        { status: 400 }
      );
    }

    let photoFileId: string | null = null;

    if (photoFile && type === "berangkat") {
      if (photoFile.size > MAX_PHOTO_SIZE) {
        return NextResponse.json(
          { error: "Ukuran foto maksimal 5MB" },
          { status: 400 }
        );
      }

      if (!ALLOWED_TYPES.includes(photoFile.type)) {
        return NextResponse.json(
          { error: "Format foto harus JPEG, PNG, atau WebP" },
          { status: 400 }
        );
      }

      try {
        const arrayBuffer = await photoFile.arrayBuffer();
        const inputBuffer = Buffer.from(arrayBuffer);
        const { filePath } = await uploadAttendanceToStorage(resolvedUserId, inputBuffer);
        photoFileId = filePath;
        console.log("[attendance] Photo uploaded successfully, path:", photoFileId);
      } catch (photoErr) {
        console.error(
          "[attendance] Photo upload FAILED:",
          photoErr instanceof Error ? photoErr.message : photoErr
        );
      }
    }

    const result = await recordAttendance({
      user_id: resolvedUserId,
      type,
      attendance_date: resolvedDate,
      recorded_by: recordedBy,
      location_lat,
      location_lng,
      notes: cleanNotes,
      todos,
      photo_file_id: photoFileId,
      source,
    });

    if (!result.record) {
      if (result.conflictReason) {
        return NextResponse.json({ error: result.conflictReason }, { status: 409 });
      }
      return NextResponse.json(
        { error: result.error || "Gagal mencatat absensi" },
        { status: result.error?.includes("migrasi") ? 400 : 500 }
      );
    }

    return NextResponse.json(result.record, { status: 201 });
  } catch (error) {
    console.error("POST /api/attendance error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * GET /api/attendance
 * Fetch current user's today + history + stats.
 */
export async function GET(request: NextRequest) {
  try {
    const session = getApiSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [today, history, stats] = await Promise.all([
      getTodayAttendance(session.userId),
      getAttendanceHistoryGrouped(session.userId, 60),
      getAttendanceStats(session.userId),
    ]);

    return NextResponse.json({ today, history, stats });
  } catch (error) {
    console.error("GET /api/attendance error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
