import { NextRequest, NextResponse } from "next/server";
import { getApiSession, requireRole } from "@/lib/api-auth";
import { getActiveUsersRoster } from "@/lib/db-attendance";

/**
 * GET /api/attendance/roster
 * Leader/Admin-only: returns active employees (id, name, role) for Izin assignment.
 */
export async function GET(request: NextRequest) {
  try {
    const session = getApiSession(request);
    if (!requireRole(session, ["admin", "noc"])) {
      return NextResponse.json(
        { error: "Hanya admin atau leader (NOC) yang dapat melihat daftar tim" },
        { status: 403 }
      );
    }

    const roster = await getActiveUsersRoster();
    return NextResponse.json({ roster });
  } catch (error) {
    console.error("GET /api/attendance/roster error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
