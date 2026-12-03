import { NextRequest, NextResponse } from "next/server";
import { getApiSession, requireRole } from "@/lib/api-auth";
import { fetchMarketingStats } from "@/lib/db";

export async function GET(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!requireRole(session, ["admin", "marketing", "noc"])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const stats = await fetchMarketingStats();
    return NextResponse.json(stats);
  } catch (error) {
    console.error("GET /api/marketing/stats error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
