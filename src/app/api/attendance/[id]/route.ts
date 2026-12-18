import { NextRequest, NextResponse } from "next/server";
import { getApiSession, requireRole } from "@/lib/api-auth";
import { deleteAttendanceIzin } from "@/lib/db-attendance";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DELETE /api/attendance/[id]
 * Cancel an `izin` record (leaders can cancel any; employees can cancel today's own).
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = getApiSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!id || !UUID_RE.test(id)) {
      return NextResponse.json({ error: "ID catatan tidak valid" }, { status: 400 });
    }

    const isLeader = requireRole(session, ["admin", "noc"]);
    const result = await deleteAttendanceIzin(id, session.userId, isLeader);

    if (!result.deleted) {
      return NextResponse.json(
        { error: result.error || "Gagal membatalkan izin" },
        { status: result.status || 400 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/attendance/[id] error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
