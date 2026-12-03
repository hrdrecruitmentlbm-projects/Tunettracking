import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/api-auth";
import { supabaseAdmin } from "@/lib/supabase-admin";

export async function POST(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    token?: unknown;
    platform?: unknown;
  } | null;

  const token = typeof body?.token === "string" ? body.token.trim() : "";
  if (!token || token.length > 4096) {
    return NextResponse.json(
      { error: "Token perangkat tidak valid" },
      { status: 400 }
    );
  }

  const platform = body?.platform === "ios" ? "ios" : "android";

  const { error } = await supabaseAdmin.from("push_tokens").upsert({
    token,
    user_id: session.userId,
    platform,
    updated_at: new Date().toISOString(),
  });

  if (error) {
    console.error("[push/register] POST error:", error);
    return NextResponse.json(
      { error: "Gagal menyimpan token" },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const session = getApiSession(request);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rawToken = request.nextUrl.searchParams.get("token");
  const token = typeof rawToken === "string" ? rawToken.trim() : "";

  if (!token || token.length > 4096) {
    return NextResponse.json(
      { error: "Token perangkat tidak valid" },
      { status: 400 }
    );
  }

  const { error } = await supabaseAdmin
    .from("push_tokens")
    .delete()
    .eq("token", token)
    .eq("user_id", session.userId);

  if (error) {
    console.error("[push/register] DELETE error:", error);
    return NextResponse.json(
      { error: "Gagal menghapus token" },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
