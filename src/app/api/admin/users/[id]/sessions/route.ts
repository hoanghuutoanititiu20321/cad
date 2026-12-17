import { NextResponse } from "next/server";
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import { requireApiAdmin } from "@/lib/auth/session";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const db = await getDb();
  const now = new Date();
  const fourteenDaysAgo = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000);

  const [targetUser] = await db
    .select({
      id: schema.users.id,
      fullName: schema.users.fullName,
      email: schema.users.email,
      phone: schema.users.phone,
      maxDevices: schema.users.maxDevices,
    })
    .from(schema.users)
    .where(eq(schema.users.id, id))
    .limit(1);

  if (!targetUser) {
    return NextResponse.json(
      { error: "Không tìm thấy người dùng." },
      { status: 404 }
    );
  }

  const rows = await db
    .select()
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.userId, id),
        gte(schema.sessions.createdAt, fourteenDaysAgo)
      )
    )
    .orderBy(desc(schema.sessions.lastActiveAt))
    .limit(30);

  const sessions = rows.map((s) => {
    const isOnline = !s.revokedAt && s.expiresAt.getTime() > now.getTime();
    return {
      id: s.id,
      deviceLabel: s.deviceLabel,
      ipAddress: s.ipAddress || "Không rõ IP",
      createdAt: s.createdAt.toISOString(),
      lastActiveAt: s.lastActiveAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      revokedAt: s.revokedAt ? s.revokedAt.toISOString() : null,
      revokedReason: s.revokedReason,
      isOnline,
    };
  });

  // Sort active/online sessions to the top
  sessions.sort((a, b) => Number(b.isOnline) - Number(a.isOnline));

  const distinctIps = new Set(
    rows.map((r) => (r.ipAddress ?? "").trim()).filter(Boolean)
  ).size;

  return NextResponse.json({
    user: targetUser,
    distinctIps,
    sessions,
  });
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const sessionId = (searchParams.get("sessionId") ?? "").trim();

    if (!sessionId) {
      return NextResponse.json(
        { error: "Thiếu mã phiên (sessionId) cần đăng xuất." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const now = new Date();

    await db
      .update(schema.sessions)
      .set({
        revokedAt: now,
        revokedReason: "ADMIN_REVOKE",
      })
      .where(
        and(
          eq(schema.sessions.id, sessionId),
          eq(schema.sessions.userId, id)
        )
      );

    await logUsage(auth.user.id, "ADMIN_REVOKE_DEVICE", {
      targetUserId: id,
      sessionId,
    });

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Đăng xuất thiết bị thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
