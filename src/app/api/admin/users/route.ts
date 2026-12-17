import { NextResponse } from "next/server";
import { and, desc, eq, gt, gte, isNull, or } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import { generateId, hashPassword } from "@/lib/auth/crypto";
import { resolveEffectivePlan, type PlanTier } from "@/lib/auth/plans";
import { requireApiAdmin } from "@/lib/auth/session";

export type SharingRiskLevel = "none" | "medium" | "high";

export async function GET(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim().toLowerCase();
  const filter = (searchParams.get("filter") ?? "ALL").toUpperCase();

  const db = await getDb();
  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const sevenDaysAheadMs = now.getTime() + 7 * 24 * 60 * 60 * 1000;

  const [allUsers, activeSessions, recent7dSessions, allPatterns] = await Promise.all([
    db.select().from(schema.users).orderBy(desc(schema.users.createdAt)),
    db
      .select({ userId: schema.sessions.userId })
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
      .select({ userId: schema.savedPatterns.userId })
      .from(schema.savedPatterns),
  ]);

  const sessionCounts = new Map<string, number>();
  for (const s of activeSessions) {
    sessionCounts.set(s.userId, (sessionCounts.get(s.userId) ?? 0) + 1);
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

  const patternCounts = new Map<string, number>();
  for (const p of allPatterns) {
    patternCounts.set(p.userId, (patternCounts.get(p.userId) ?? 0) + 1);
  }

  const enriched = allUsers
    .map((u) => {
      const { effectivePlan, isExpired } = resolveEffectivePlan(
        u.plan,
        u.planExpiresAt
      );
      const isExpiringSoon =
        u.role !== "ADMIN" &&
        (effectivePlan === "PRO" || effectivePlan === "STUDIO") &&
        Boolean(u.planExpiresAt) &&
        u.planExpiresAt!.getTime() > now.getTime() &&
        u.planExpiresAt!.getTime() <= sevenDaysAheadMs;

      const distinctIps7d = ipsByUser.get(u.id)?.size ?? 0;
      const kickedCount7d = kickedByUser.get(u.id) ?? 0;
      const sharingRisk: SharingRiskLevel =
        u.role === "ADMIN"
          ? "none"
          : distinctIps7d >= 3 || kickedCount7d >= 3
            ? "high"
            : (distinctIps7d >= 2 && u.maxDevices <= 1) || kickedCount7d >= 1
              ? "medium"
              : "none";

      return {
        id: u.id,
        email: u.email,
        phone: u.phone,
        fullName: u.fullName,
        role: u.role,
        rawPlan: u.plan,
        effectivePlan,
        isExpired,
        isExpiringSoon,
        planExpiresAt: u.planExpiresAt ? u.planExpiresAt.toISOString() : null,
        maxDevices: u.maxDevices,
        isActive: u.isActive,
        adminNote: u.adminNote,
        activeSessions: sessionCounts.get(u.id) ?? 0,
        distinctIps7d,
        kickedCount7d,
        sharingRisk,
        savedPatternsCount: patternCounts.get(u.id) ?? 0,
        createdAt: u.createdAt.toISOString(),
      };
    })
    .filter((u) => {
      if (q) {
        const hay = `${u.fullName} ${u.email} ${u.phone ?? ""} ${u.adminNote ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === "PRO") return u.effectivePlan === "PRO";
      if (filter === "STUDIO") return u.effectivePlan === "STUDIO";
      if (filter === "FREE") return u.effectivePlan === "FREE" && u.role !== "ADMIN";
      if (filter === "EXPIRING") return u.isExpiringSoon;
      if (filter === "SUSPICIOUS") return u.sharingRisk !== "none";
      if (filter === "EXPIRED") return u.isExpired;
      if (filter === "LOCKED") return !u.isActive;
      return true;
    });

  return NextResponse.json({ users: enriched });
}

interface AdminCreateUserBody {
  fullName?: string;
  email?: string;
  phone?: string;
  password?: string;
  plan?: PlanTier;
  durationDays?: number;
  maxDevices?: number;
  adminNote?: string;
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as AdminCreateUserBody;
    const fullName = (body.fullName ?? "").trim();
    const email = (body.email ?? "").trim().toLowerCase();
    const phone = (body.phone ?? "").trim().replace(/\s+/g, "");
    const password = body.password ?? "";
    const plan: PlanTier =
      body.plan === "PRO" || body.plan === "STUDIO" ? body.plan : "FREE";
    const durationDays = Number(body.durationDays ?? 30);
    const maxDevices = Math.max(
      1,
      Math.min(20, Number(body.maxDevices ?? (plan === "STUDIO" ? 3 : 1)))
    );

    if (fullName.length < 2) {
      return NextResponse.json({ error: "Vui lòng nhập họ tên." }, { status: 400 });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Email không hợp lệ." }, { status: 400 });
    }
    if (password.length < 6) {
      return NextResponse.json(
        { error: "Mật khẩu phải từ 6 ký tự trở lên." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const existing = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(
        phone
          ? or(eq(schema.users.email, email), eq(schema.users.phone, phone))
          : eq(schema.users.email, email)
      )
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { error: "Email hoặc SĐT này đã tồn tại trong hệ thống." },
        { status: 409 }
      );
    }

    const now = new Date();
    const planExpiresAt =
      plan === "FREE" || durationDays <= 0
        ? null
        : new Date(now.getTime() + durationDays * 24 * 60 * 60 * 1000);

    const [created] = await db
      .insert(schema.users)
      .values({
        id: generateId("usr"),
        email,
        phone: phone || null,
        fullName,
        passwordHash: hashPassword(password),
        role: "USER",
        plan,
        planExpiresAt,
        maxDevices,
        isActive: true,
        adminNote: body.adminNote?.trim() || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    await logUsage(auth.user.id, "ADMIN_CREATE_USER", {
      targetUserId: created.id,
      email: created.email,
      plan,
      durationDays,
    });

    return NextResponse.json({ ok: true, id: created.id }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể tạo tài khoản.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
