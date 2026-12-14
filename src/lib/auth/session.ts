import { cookies, headers } from "next/headers";
import { and, asc, desc, eq, gt, inArray, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { UserRow } from "@/lib/db/schema";
import {
  generateId,
  generateSessionToken,
  hashSessionToken,
  parseDeviceLabel,
} from "./crypto";
import {
  hasProAccess,
  resolveEffectivePlan,
  type PublicUser,
} from "./plans";

export const SESSION_COOKIE_NAME = "formcad_session";
const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const LAST_ACTIVE_TOUCH_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

export function toPublicUser(row: UserRow): PublicUser {
  const { effectivePlan, isExpired } = resolveEffectivePlan(
    row.plan,
    row.planExpiresAt
  );
  return {
    id: row.id,
    email: row.email,
    phone: row.phone,
    fullName: row.fullName,
    role: row.role,
    rawPlan: row.plan,
    effectivePlan,
    planExpiresAt: row.planExpiresAt ? row.planExpiresAt.toISOString() : null,
    isExpired,
    maxDevices: row.maxDevices,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface AuthContext {
  user: PublicUser | null;
  sessionId: string | null;
  kicked: boolean;
  kickedReason: string | null;
}

export async function getAuthContext(): Promise<AuthContext> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) {
    return { user: null, sessionId: null, kicked: false, kickedReason: null };
  }

  const tokenHash = hashSessionToken(rawToken);
  const db = await getDb();

  const rows = await db
    .select({
      session: schema.sessions,
      user: schema.users,
    })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.sessions.userId, schema.users.id))
    .where(eq(schema.sessions.tokenHash, tokenHash))
    .limit(1);

  if (rows.length === 0) {
    return { user: null, sessionId: null, kicked: false, kickedReason: null };
  }

  const { session, user } = rows[0];
  const now = new Date();

  if (session.revokedAt) {
    return {
      user: null,
      sessionId: null,
      kicked:
        session.revokedReason === "NEW_DEVICE_LOGIN" ||
        session.revokedReason === "ADMIN_REVOKE" ||
        session.revokedReason === "DEVICE_LIMIT_REDUCED",
      kickedReason: session.revokedReason,
    };
  }

  if (session.expiresAt.getTime() <= now.getTime()) {
    return { user: null, sessionId: null, kicked: false, kickedReason: null };
  }

  if (!user.isActive) {
    return {
      user: null,
      sessionId: null,
      kicked: true,
      kickedReason: "ACCOUNT_DISABLED",
    };
  }

  // Throttle lastActiveAt updates
  if (now.getTime() - session.lastActiveAt.getTime() > LAST_ACTIVE_TOUCH_INTERVAL_MS) {
    await db
      .update(schema.sessions)
      .set({ lastActiveAt: now })
      .where(eq(schema.sessions.id, session.id));
  }

  return {
    user: toPublicUser(user),
    sessionId: session.id,
    kicked: false,
    kickedReason: null,
  };
}

async function shouldUseSecureCookie(): Promise<boolean> {
  if (process.env.NODE_ENV !== "production") return false;
  const hdrs = await headers();
  const host = (hdrs.get("host") ?? "").toLowerCase();
  const proto = (hdrs.get("x-forwarded-proto") ?? "").toLowerCase();
  if (proto === "https") return true;
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) {
    return false;
  }
  return true;
}

export async function setSessionCookie(rawToken: string, expiresAt: Date): Promise<void> {
  const [cookieStore, secure] = await Promise.all([
    cookies(),
    shouldUseSecureCookie(),
  ]);
  cookieStore.set(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    expires: expiresAt,
  });
}

export async function clearSessionCookie(): Promise<void> {
  const [cookieStore, secure] = await Promise.all([
    cookies(),
    shouldUseSecureCookie(),
  ]);
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 0,
  });
}

export async function createSessionWithDeviceLimit(
  user: UserRow
): Promise<{ sessionId: string; rawToken: string; expiresAt: Date; kickedCount: number }> {
  const db = await getDb();
  const hdrs = await headers();
  const ua = hdrs.get("user-agent");
  const ip =
    hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    hdrs.get("x-real-ip") ||
    null;

  const now = new Date();
  const maxDevices = Math.max(1, user.maxDevices || 1);

  // Find active sessions for this user, oldest active first
  const activeSessions = await db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.userId, user.id),
        isNull(schema.sessions.revokedAt),
        gt(schema.sessions.expiresAt, now)
      )
    )
    .orderBy(asc(schema.sessions.lastActiveAt));

  let kickedCount = 0;
  if (activeSessions.length >= maxDevices) {
    const excessCount = activeSessions.length - maxDevices + 1;
    const toRevokeIds = activeSessions.slice(0, excessCount).map((s) => s.id);
    if (toRevokeIds.length > 0) {
      await db
        .update(schema.sessions)
        .set({
          revokedAt: now,
          revokedReason: "NEW_DEVICE_LOGIN",
        })
        .where(inArray(schema.sessions.id, toRevokeIds));
      kickedCount = toRevokeIds.length;
    }
  }

  const { rawToken, tokenHash } = generateSessionToken();
  const sessionId = generateId("ses");
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS);

  await db.insert(schema.sessions).values({
    id: sessionId,
    userId: user.id,
    tokenHash,
    deviceLabel: parseDeviceLabel(ua),
    ipAddress: ip,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
  });

  await setSessionCookie(rawToken, expiresAt);

  return { sessionId, rawToken, expiresAt, kickedCount };
}

export async function revokeCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (rawToken) {
    const db = await getDb();
    await db
      .update(schema.sessions)
      .set({ revokedAt: new Date(), revokedReason: "USER_LOGOUT" })
      .where(eq(schema.sessions.tokenHash, hashSessionToken(rawToken)));
  }
  await clearSessionCookie();
}

export async function revokeAllUserSessions(
  userId: string,
  reason: "ADMIN_REVOKE" | "PASSWORD_CHANGED" | "USER_LOGOUT",
  exceptSessionId?: string
): Promise<void> {
  const db = await getDb();
  const active = await db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(and(eq(schema.sessions.userId, userId), isNull(schema.sessions.revokedAt)));

  const ids = active
    .map((s) => s.id)
    .filter((id) => !exceptSessionId || id !== exceptSessionId);

  if (ids.length > 0) {
    await db
      .update(schema.sessions)
      .set({ revokedAt: new Date(), revokedReason: reason })
      .where(inArray(schema.sessions.id, ids));
  }
}

/**
 * Immediately trims active sessions down to `maxDevices`, keeping the most
 * recently active sessions and revoking older excess sessions.
 */
export async function enforceDeviceLimitForUser(
  userId: string,
  maxDevices: number
): Promise<number> {
  const db = await getDb();
  const now = new Date();
  const limit = Math.max(1, Math.round(maxDevices));

  const active = await db
    .select({ id: schema.sessions.id })
    .from(schema.sessions)
    .where(
      and(
        eq(schema.sessions.userId, userId),
        isNull(schema.sessions.revokedAt),
        gt(schema.sessions.expiresAt, now)
      )
    )
    .orderBy(desc(schema.sessions.lastActiveAt), desc(schema.sessions.createdAt));

  if (active.length <= limit) return 0;

  const toRevokeIds = active.slice(limit).map((s) => s.id);
  await db
    .update(schema.sessions)
    .set({
      revokedAt: now,
      revokedReason: "DEVICE_LIMIT_REDUCED",
    })
    .where(inArray(schema.sessions.id, toRevokeIds));

  return toRevokeIds.length;
}

export async function requireApiAuth(): Promise<
  | { ok: true; user: PublicUser; sessionId: string }
  | { ok: false; status: 401; error: string; kicked?: boolean }
> {
  const ctx = await getAuthContext();
  if (!ctx.user || !ctx.sessionId) {
    return {
      ok: false,
      status: 401,
      error: ctx.kicked
        ? "Tài khoản đã được đăng nhập trên thiết bị khác. Vui lòng đăng nhập lại."
        : "Vui lòng đăng nhập tài khoản FormCAD để tiếp tục.",
      kicked: ctx.kicked,
    };
  }
  return { ok: true, user: ctx.user, sessionId: ctx.sessionId };
}

export async function requireApiPro(): Promise<
  | { ok: true; user: PublicUser; sessionId: string }
  | { ok: false; status: 401 | 403; error: string; code: "UNAUTHENTICATED" | "UPGRADE_REQUIRED" }
> {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return { ok: false, status: 401, error: auth.error, code: "UNAUTHENTICATED" };
  }
  if (!hasProAccess(auth.user)) {
    return {
      ok: false,
      status: 403,
      error:
        "Tính năng này dành cho Gói Chuyên nghiệp (Pro). Vui lòng liên hệ đội ngũ FormCAD để nâng cấp gói.",
      code: "UPGRADE_REQUIRED",
    };
  }
  return auth;
}

export async function requireApiAdmin(): Promise<
  | { ok: true; user: PublicUser; sessionId: string }
  | { ok: false; status: 401 | 403; error: string }
> {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return { ok: false, status: 401, error: auth.error };
  }
  if (auth.user.role !== "ADMIN") {
    return {
      ok: false,
      status: 403,
      error: "Bạn không có quyền truy cập khu vực quản trị.",
    };
  }
  return auth;
}
