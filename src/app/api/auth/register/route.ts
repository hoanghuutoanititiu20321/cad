import { NextResponse } from "next/server";
import { eq, or } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import { generateId, hashPassword } from "@/lib/auth/crypto";
import { createSessionWithDeviceLimit, toPublicUser } from "@/lib/auth/session";

interface RegisterBody {
  fullName?: string;
  email?: string;
  phone?: string;
  password?: string;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as RegisterBody;
    const fullName = (body.fullName ?? "").trim();
    const email = (body.email ?? "").trim().toLowerCase();
    const phone = (body.phone ?? "").trim().replace(/\s+/g, "");
    const password = body.password ?? "";

    if (fullName.length < 2 || fullName.length > 100) {
      return NextResponse.json(
        { error: "Vui lòng nhập họ tên hợp lệ (từ 2 đến 100 ký tự)." },
        { status: 400 }
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: "Địa chỉ email không hợp lệ." },
        { status: 400 }
      );
    }

    if (phone && !/^[0-9+()-]{8,16}$/.test(phone)) {
      return NextResponse.json(
        { error: "Số điện thoại không hợp lệ." },
        { status: 400 }
      );
    }

    if (password.length < 6 || password.length > 128) {
      return NextResponse.json(
        { error: "Mật khẩu phải có ít nhất 6 ký tự." },
        { status: 400 }
      );
    }

    const db = await getDb();

    const existing = await db
      .select({ id: schema.users.id, email: schema.users.email, phone: schema.users.phone })
      .from(schema.users)
      .where(
        phone
          ? or(eq(schema.users.email, email), eq(schema.users.phone, phone))
          : eq(schema.users.email, email)
      )
      .limit(1);

    if (existing.length > 0) {
      const conflictField = existing[0].email === email ? "Email" : "Số điện thoại";
      return NextResponse.json(
        { error: `${conflictField} này đã được đăng ký tài khoản FormCAD.` },
        { status: 409 }
      );
    }

    const now = new Date();
    const newUserId = generateId("usr");
    const [created] = await db
      .insert(schema.users)
      .values({
        id: newUserId,
        email,
        phone: phone || null,
        fullName,
        passwordHash: hashPassword(password),
        role: "USER",
        plan: "FREE",
        planExpiresAt: null,
        maxDevices: 1,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await createSessionWithDeviceLimit(created);
    await logUsage(created.id, "REGISTER", { email });

    return NextResponse.json(
      { user: toPublicUser(created) },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể đăng ký tài khoản lúc này.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
