import { NextResponse } from "next/server";
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireApiAuth, revokeAllUserSessions } from "@/lib/auth/session";

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = await getDb();
  const now = new Date();
  const rows = await db
    .select({
      id: schema.sessions.id,
      deviceLabel: schema.sessions.deviceLabel,
      ipAddress: schema.sessions.ipAddress,
      createdAt: schema.sessions.createdAt,
      lastActiveAt: schema.sessions.lastActiveAt,
    })
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.userId, auth.user.id),
        isNull(schema.sessions.revokedAt),
        gt(schema.sessions.expiresAt, now)
      )
    )
    .orderBy(desc(schema.sessions.lastActiveAt));

  return NextResponse.json({
    sessions: rows.map((r) => ({
      id: r.id,
      deviceLabel: r.deviceLabel,
      ipAddress: r.ipAddress,
      createdAt: r.createdAt.toISOString(),
      lastActiveAt: r.lastActiveAt.toISOString(),
      isCurrent: r.id === auth.sessionId,
    })),
  });
}

export async function DELETE() {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  await revokeAllUserSessions(auth.user.id, "USER_LOGOUT", auth.sessionId);
  return NextResponse.json({ ok: true });
}
