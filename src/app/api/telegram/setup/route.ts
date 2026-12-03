import { NextRequest, NextResponse } from "next/server";
import { getApiSession, requireRole } from "@/lib/api-auth";
import { setWebhook, getWebhookInfo } from "@/lib/telegram";

// POST /api/telegram/setup - Set the webhook URL (admin only)
// GET  /api/telegram/setup - Get current webhook info (admin only)
export async function POST(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!requireRole(session, ["admin"])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const rawUrl =
      typeof body?.url === "string" && body.url.trim()
        ? body.url.trim()
        : process.env.NEXT_PUBLIC_APP_URL || "https://tunettracking.vercel.app";

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return NextResponse.json({ error: "URL webhook tidak valid" }, { status: 400 });
    }
    if (parsedUrl.protocol !== "https:") {
      return NextResponse.json(
        { error: "URL webhook harus menggunakan HTTPS" },
        { status: 400 }
      );
    }

    const base = parsedUrl.toString().replace(/\/+$/, "");
    const webhookUrl = `${base}/api/telegram/webhook`;

    const success = await setWebhook(webhookUrl);

    if (success) {
      return NextResponse.json({
        ok: true,
        message: "Webhook set successfully",
        webhookUrl,
      });
    }

    return NextResponse.json(
      { ok: false, error: "Failed to set webhook" },
      { status: 500 }
    );
  } catch (error) {
    console.error("Setup error:", error);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!requireRole(session, ["admin"])) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const info = await getWebhookInfo();
  return NextResponse.json({
    ok: true,
    webhook: info,
  });
}
