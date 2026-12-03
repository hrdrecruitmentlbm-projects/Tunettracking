import crypto from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { sendTelegramNotification } from "@/lib/telegram-sender";
import { sendPushToUser } from "@/lib/push-sender";

const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "";

function webhookSecretMatches(provided: string | null): boolean {
  if (!WEBHOOK_SECRET || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(WEBHOOK_SECRET);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function POST(request: NextRequest) {
  if (!WEBHOOK_SECRET) {
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 503 }
    );
  }

  const secretHeader = request.headers.get("x-webhook-secret");
  if (!webhookSecretMatches(secretHeader)) {
    return NextResponse.json({ error: "Invalid secret" }, { status: 401 });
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
      { error: "Notification dispatch failed" },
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
