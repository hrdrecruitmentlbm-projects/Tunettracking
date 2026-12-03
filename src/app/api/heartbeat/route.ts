import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/api-auth";
import { supabase } from "@/lib/supabase";

// Online threshold: 1 minute since last heartbeat
const ACTIVE_THRESHOLD_MS = 60 * 1000;

export async function POST(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await request.json().catch(() => ({}))) as { user_id?: string };
    if (body.user_id && body.user_id !== session.userId) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { error } = await supabase
      .from("user_sessions")
      .upsert({ user_id: session.userId, last_seen: new Date().toISOString() });

    if (error) {
      console.error("Heartbeat upsert error:", error);
      return NextResponse.json(
        { error: "Heartbeat failed" },
        { status: 500 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("Heartbeat endpoint error:", err);
    return NextResponse.json(
      { error: "Internal error" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const thresholdIso = new Date(Date.now() - ACTIVE_THRESHOLD_MS).toISOString();

    const { count, error } = await supabase
      .from("user_sessions")
      .select("user_id", { count: "exact", head: true })
      .gt("last_seen", thresholdIso);

    if (error) {
      console.error("Active count error:", error);
      return NextResponse.json(
        { error: "Failed to count active users" },
        { status: 500 }
      );
    }

    return NextResponse.json({
      activeCount: count ?? 0,
      thresholdMs: ACTIVE_THRESHOLD_MS,
    });
  } catch (err) {
    console.error("Active count endpoint error:", err);
    return NextResponse.json(
      { error: "Internal error" },
      { status: 500 }
    );
  }
}
