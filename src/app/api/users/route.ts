import { NextRequest, NextResponse } from "next/server";
import { createUser, fetchUsersWithPins } from "@/lib/db";
import { getApiSession, requireRole } from "@/lib/api-auth";
import { USER_ROLES } from "@/types";

export async function GET(request: NextRequest) {
  try {
    const session = getApiSession(request);
    if (!session) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!requireRole(session, ["admin"])) {
      return NextResponse.json(
        { error: "Only admins can list users with credentials" },
        { status: 403 }
      );
    }

    const users = await fetchUsersWithPins();
    return NextResponse.json(users);
  } catch (error) {
    console.error("GET /api/users error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = getApiSession(request);
    if (!requireRole(session, ["admin"])) {
      return NextResponse.json(
        { error: "Only admins can create users" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { name, role, phone, pin, telegram_id } = body;

    if (!name || !role || !phone || !pin) {
      return NextResponse.json(
        { error: "Missing required fields: name, role, phone, pin" },
        { status: 400 }
      );
    }

    if (pin.length !== 4 || !/^\d{4}$/.test(pin)) {
      return NextResponse.json(
        { error: "PIN must be exactly 4 digits" },
        { status: 400 }
      );
    }

    if (!USER_ROLES.includes(role)) {
      return NextResponse.json(
        { error: `Role must be one of: ${USER_ROLES.join(", ")}` },
        { status: 400 }
      );
    }

    const user = await createUser({ name, role, phone, pin, telegram_id });

    if (!user) {
      return NextResponse.json({ error: "Failed to create user" }, { status: 500 });
    }

    return NextResponse.json(user, { status: 201 });
  } catch (error) {
    console.error("POST /api/users error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
