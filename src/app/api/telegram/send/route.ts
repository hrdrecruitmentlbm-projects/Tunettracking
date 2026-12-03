import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/api-auth";
import { supabase } from "@/lib/supabase";
import { sendTelegramNotification } from "@/lib/telegram-sender";

export async function POST(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const notificationId =
    typeof body?.notification_id === "string" ? body.notification_id.trim() : "";
  if (!notificationId) {
    return NextResponse.json(
      { error: "notification_id required" },
      { status: 400 }
    );
  }

  const { data: notif } = await supabase
    .from("notifications")
    .select("user_id")
    .eq("id", notificationId)
    .maybeSingle();

  if (
    notif &&
    notif.user_id !== session.userId &&
    session.role !== "admin" &&
    session.role !== "noc"
  ) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const result = await sendTelegramNotification(notificationId);

  if (!result.ok) {
    console.error("[telegram/send] failed:", result.error, result.detail);
    return NextResponse.json(
      { error: result.error },
      { status: 502 }
    );
  }

  return NextResponse.json({ ok: true, skipped: result.skipped });
}
