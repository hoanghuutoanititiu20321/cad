import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/auth/crypto";
import { requireApiAuth, revokeAllUserSessions } from "@/lib/auth/session";

interface ChangePasswordBody {
  currentPassword?: string;
  newPassword?: string;
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as ChangePasswordBody;
    const currentPassword = body.currentPassword ?? "";
    const newPassword = body.newPassword ?? "";

    if (!currentPassword || newPassword.length < 6 || newPassword.length > 128) {
      return NextResponse.json(
        { error: "Mật khẩu mới cần tối thiểu 6 ký tự." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const [row] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, auth.user.id))
      .limit(1);

    if (!row || !verifyPassword(currentPassword, row.passwordHash)) {
      return NextResponse.json(
        { error: "Mật khẩu hiện tại không chính xác." },
        { status: 400 }
      );
    }

    await db
      .update(schema.users)
      .set({
        passwordHash: hashPassword(newPassword),
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, auth.user.id));

    // Revoke all other devices except current session
    await revokeAllUserSessions(auth.user.id, "PASSWORD_CHANGED", auth.sessionId);

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể đổi mật khẩu.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
