import { NextResponse } from "next/server";
import { and, desc, eq, gt, gte, isNull, like } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { resolveEffectivePlan } from "@/lib/auth/plans";
import { requireApiAdmin } from "@/lib/auth/session";

export async function GET() {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = await getDb();
  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [allUsers, activeSessions, pendingRequests, exports30d, recentLogs] =
    await Promise.all([
      db.select().from(schema.users),
      db
        .select({ id: schema.sessions.id })
        .from(schema.sessions)
        .where(
          and(
            isNull(schema.sessions.revokedAt),
            gt(schema.sessions.expiresAt, now)
          )
        ),
      db
        .select({ id: schema.upgradeRequests.id })
        .from(schema.upgradeRequests)
        .where(eq(schema.upgradeRequests.status, "PENDING")),
      db
        .select({ id: schema.usageLogs.id })
        .from(schema.usageLogs)
        .where(
          and(
            like(schema.usageLogs.action, "EXPORT_%"),
            gte(schema.usageLogs.createdAt, thirtyDaysAgo)
          )
        ),
      db
        .select({
          id: schema.usageLogs.id,
          action: schema.usageLogs.action,
          meta: schema.usageLogs.meta,
          createdAt: schema.usageLogs.createdAt,
          userEmail: schema.users.email,
          userName: schema.users.fullName,
        })
        .from(schema.usageLogs)
        .leftJoin(schema.users, eq(schema.usageLogs.userId, schema.users.id))
        .orderBy(desc(schema.usageLogs.createdAt))
        .limit(30),
    ]);

  let proActiveCount = 0;
  let studioActiveCount = 0;
  let expiredPaidCount = 0;
  let freeCount = 0;
  let expiringSoonCount = 0;
  const sevenDaysFromNow = now.getTime() + 7 * 24 * 60 * 60 * 1000;

  for (const u of allUsers) {
    if (u.role === "ADMIN") continue;
    const { effectivePlan, isExpired } = resolveEffectivePlan(
      u.plan,
      u.planExpiresAt
    );
    if (effectivePlan === "PRO") {
      proActiveCount++;
      if (u.planExpiresAt && u.planExpiresAt.getTime() <= sevenDaysFromNow) {
        expiringSoonCount++;
      }
    } else if (effectivePlan === "STUDIO") {
      studioActiveCount++;
      if (u.planExpiresAt && u.planExpiresAt.getTime() <= sevenDaysFromNow) {
        expiringSoonCount++;
      }
    } else {
      freeCount++;
      if (isExpired) expiredPaidCount++;
    }
  }

  return NextResponse.json({
    stats: {
      totalUsers: allUsers.filter((u) => u.role !== "ADMIN").length,
      proActiveCount,
      studioActiveCount,
      freeCount,
      expiredPaidCount,
      expiringSoonCount,
      pendingRequestsCount: pendingRequests.length,
      activeSessionsCount: activeSessions.length,
      exports30dCount: exports30d.length,
    },
    recentLogs: recentLogs.map((l) => ({
      id: l.id,
      action: l.action,
      meta: l.meta,
      createdAt: l.createdAt.toISOString(),
      userEmail: l.userEmail ?? "—",
      userName: l.userName ?? "Hệ thống",
    })),
  });
}
