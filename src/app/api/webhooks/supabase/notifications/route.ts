import { NextRequest, NextResponse } from "next/server";
import { sendTelegramNotification } from "@/lib/telegram-sender";
import { sendPushToUser } from "@/lib/push-sender";

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "";

export async function POST(request: NextRequest) {
  const secretHeader = request.headers.get("x-webhook-secret");
  if (WEBHOOK_SECRET) {
    if (secretHeader !== WEBHOOK_SECRET) {
      return NextResponse.json({ error: "Invalid secret" }, { status: 401 });
    }
  }

  const body = await request.json().catch(() => null);

  const record = body?.record;
  const notificationId = record?.id;
  const eventType = body?.event ?? body?.type;

  if (eventType !== "INSERT" || !notificationId) {
    return NextResponse.json({ ok: true, skipped: "non-insert or no id" });
  }

  try {
    if (record?.user_id && record?.title) {
      const pushResult = await sendPushToUser(
        String(record.user_id),
        String(record.title),
        String(record.message ?? ""),
        {
          notificationId: String(notificationId),
          type: String(record.type ?? ""),
        }
      );
      if (!pushResult.ok) {
        console.error(
          "[supabase-webhook] push dispatch failed for",
          notificationId,
          pushResult.error
        );
      }
    }
  } catch (pushError) {
    console.error("[supabase-webhook] unexpected push error:", pushError);
  }

  const result = await sendTelegramNotification(notificationId);

  if (!result.ok) {
    console.error(
      "[supabase-webhook] dispatch failed for",
      notificationId,
      result.error,
      result.detail
    );
    return NextResponse.json(
      { error: result.error, detail: result.detail },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, skipped: result.skipped });
}

export async function GET() {
  return NextResponse.json({
    status: "Supabase notifications webhook is active",
    timestamp: new Date().toISOString(),
  });
}
