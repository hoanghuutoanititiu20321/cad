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
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [allUsers, activeSessions, recent7dSessions, pendingRequests, exports30d, recentLogs] =
    await Promise.all([
      db.select().from(schema.users),
      db
        .select({ id: schema.sessions.id, userId: schema.sessions.userId })
        .from(schema.sessions)
        .where(
          and(
            isNull(schema.sessions.revokedAt),
            gt(schema.sessions.expiresAt, now)
          )
        ),
      db
        .select({
          userId: schema.sessions.userId,
          ipAddress: schema.sessions.ipAddress,
          revokedReason: schema.sessions.revokedReason,
        })
        .from(schema.sessions)
        .where(gte(schema.sessions.createdAt, sevenDaysAgo)),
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

  const activeByUser = new Map<string, number>();
  for (const s of activeSessions) {
    activeByUser.set(s.userId, (activeByUser.get(s.userId) ?? 0) + 1);
  }

  const ipsByUser = new Map<string, Set<string>>();
  const kickedByUser = new Map<string, number>();
  for (const s of recent7dSessions) {
    const ip = (s.ipAddress ?? "").trim();
    if (ip && ip !== "127.0.0.1" && ip !== "::1") {
      const set = ipsByUser.get(s.userId) ?? new Set<string>();
      set.add(ip);
      ipsByUser.set(s.userId, set);
    }
    if (
      s.revokedReason === "NEW_DEVICE_LOGIN" ||
      s.revokedReason === "DEVICE_LIMIT_REDUCED"
    ) {
      kickedByUser.set(s.userId, (kickedByUser.get(s.userId) ?? 0) + 1);
    }
  }

  let proActiveCount = 0;
  let studioActiveCount = 0;
  let expiredPaidCount = 0;
  let freeCount = 0;
  let expiringSoonCount = 0;
  const sevenDaysFromNow = now.getTime() + 7 * 24 * 60 * 60 * 1000;

  const expiringSoonUsers: Array<{
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
    plan: "PRO" | "STUDIO";
    planExpiresAt: string;
    daysLeft: number;
  }> = [];

  const suspiciousUsers: Array<{
    id: string;
    fullName: string;
    email: string;
    phone: string | null;
    effectivePlan: string;
    maxDevices: number;
    activeSessions: number;
    distinctIps7d: number;
    kickedCount7d: number;
    sharingRisk: "medium" | "high";
  }> = [];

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
        const daysLeft = Math.max(
          0,
          Math.ceil((u.planExpiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
        );
        expiringSoonUsers.push({
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone,
          plan: "PRO",
          planExpiresAt: u.planExpiresAt.toISOString(),
          daysLeft,
        });
      }
    } else if (effectivePlan === "STUDIO") {
      studioActiveCount++;
      if (u.planExpiresAt && u.planExpiresAt.getTime() <= sevenDaysFromNow) {
        expiringSoonCount++;
        const daysLeft = Math.max(
          0,
          Math.ceil((u.planExpiresAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000))
        );
        expiringSoonUsers.push({
          id: u.id,
          fullName: u.fullName,
          email: u.email,
          phone: u.phone,
          plan: "STUDIO",
          planExpiresAt: u.planExpiresAt.toISOString(),
          daysLeft,
        });
      }
    } else {
      freeCount++;
      if (isExpired) expiredPaidCount++;
    }

    const distinctIps7d = ipsByUser.get(u.id)?.size ?? 0;
    const kickedCount7d = kickedByUser.get(u.id) ?? 0;
    const risk =
      distinctIps7d >= 3 || kickedCount7d >= 3
        ? "high"
        : (distinctIps7d >= 2 && u.maxDevices <= 1) || kickedCount7d >= 1
          ? "medium"
          : null;
    if (risk) {
      suspiciousUsers.push({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        phone: u.phone,
        effectivePlan,
        maxDevices: u.maxDevices,
        activeSessions: activeByUser.get(u.id) ?? 0,
        distinctIps7d,
        kickedCount7d,
        sharingRisk: risk,
      });
    }
  }

  expiringSoonUsers.sort((a, b) => a.daysLeft - b.daysLeft);
  suspiciousUsers.sort((a, b) => {
    if (a.sharingRisk !== b.sharingRisk) return a.sharingRisk === "high" ? -1 : 1;
    return b.distinctIps7d + b.kickedCount7d - (a.distinctIps7d + a.kickedCount7d);
  });

  return NextResponse.json({
    stats: {
      totalUsers: allUsers.filter((u) => u.role !== "ADMIN").length,
      proActiveCount,
      studioActiveCount,
      freeCount,
      expiredPaidCount,
      expiringSoonCount,
      suspiciousCount: suspiciousUsers.length,
      pendingRequestsCount: pendingRequests.length,
      activeSessionsCount: activeSessions.length,
      exports30dCount: exports30d.length,
    },
    expiringSoonUsers,
    suspiciousUsers,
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
