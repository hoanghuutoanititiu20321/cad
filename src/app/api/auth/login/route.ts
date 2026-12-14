import { NextResponse } from "next/server";
import { eq, or } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import { verifyPassword } from "@/lib/auth/crypto";
import { createSessionWithDeviceLimit, toPublicUser } from "@/lib/auth/session";

interface LoginBody {
  identifier?: string;
  password?: string;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as LoginBody;
    const rawIdentifier = (body.identifier ?? "").trim();
    const emailCandidate = rawIdentifier.toLowerCase();
    const phoneCandidate = rawIdentifier.replace(/\s+/g, "");
    const password = body.password ?? "";

    if (!rawIdentifier || !password) {
      return NextResponse.json(
        { error: "Vui lòng nhập Email / Số điện thoại và mật khẩu." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const rows = await db
      .select()
      .from(schema.users)
      .where(
        or(
          eq(schema.users.email, emailCandidate),
          eq(schema.users.phone, phoneCandidate)
        )
      )
      .limit(1);

    if (rows.length === 0) {
      return NextResponse.json(
        { error: "Thông tin đăng nhập hoặc mật khẩu không chính xác." },
        { status: 401 }
      );
    }

    const user = rows[0];
    if (!verifyPassword(password, user.passwordHash)) {
      return NextResponse.json(
        { error: "Thông tin đăng nhập hoặc mật khẩu không chính xác." },
        { status: 401 }
      );
    }

    if (!user.isActive) {
      return NextResponse.json(
        {
          error:
            "Tài khoản của bạn đang tạm khóa. Vui lòng liên hệ đội ngũ hỗ trợ FormCAD.",
        },
        { status: 403 }
      );
    }

    const { kickedCount } = await createSessionWithDeviceLimit(user);
    await logUsage(user.id, "LOGIN", { kickedCount });

    return NextResponse.json({
      user: toPublicUser(user),
      kickedOtherDevices: kickedCount,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Đăng nhập thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
