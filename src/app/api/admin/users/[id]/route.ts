import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import { hashPassword } from "@/lib/auth/crypto";
import type { PlanTier } from "@/lib/auth/plans";
import {
  enforceDeviceLimitForUser,
  requireApiAdmin,
  revokeAllUserSessions,
} from "@/lib/auth/session";

interface AdminUpdateUserBody {
  plan?: PlanTier;
  addDays?: number;
  planExpiresAt?: string | null;
  maxDevices?: number;
  isActive?: boolean;
  adminNote?: string | null;
  resetPassword?: string;
  revokeSessions?: boolean;
  fullName?: string;
  phone?: string | null;
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await context.params;
    const body = (await request.json()) as AdminUpdateUserBody;
    const db = await getDb();

    const [target] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, id))
      .limit(1);

    if (!target) {
      return NextResponse.json(
        { error: "Không tìm thấy người dùng." },
        { status: 404 }
      );
    }

    const now = new Date();
    const updates: Partial<typeof schema.users.$inferInsert> = {
      updatedAt: now,
    };

    if (body.fullName !== undefined && body.fullName.trim().length >= 2) {
      updates.fullName = body.fullName.trim();
    }
    if (body.phone !== undefined) {
      updates.phone = body.phone ? body.phone.trim().replace(/\s+/g, "") : null;
    }
    if (body.plan === "FREE" || body.plan === "PRO" || body.plan === "STUDIO") {
      updates.plan = body.plan;
      if (body.plan === "FREE") {
        updates.planExpiresAt = null;
      }
    }

    if (typeof body.addDays === "number" && body.addDays > 0) {
      const baseTime =
        target.planExpiresAt && target.planExpiresAt.getTime() > now.getTime()
          ? target.planExpiresAt.getTime()
          : now.getTime();
      updates.planExpiresAt = new Date(
        baseTime + body.addDays * 24 * 60 * 60 * 1000
      );
      if ((updates.plan ?? target.plan) === "FREE") {
        updates.plan = "PRO";
      }
    } else if (body.planExpiresAt !== undefined) {
      updates.planExpiresAt = body.planExpiresAt
        ? new Date(body.planExpiresAt)
        : null;
    }

    if (typeof body.maxDevices === "number") {
      updates.maxDevices = Math.max(1, Math.min(20, Math.round(body.maxDevices)));
    }

    if (typeof body.isActive === "boolean") {
      if (target.id === auth.user.id && !body.isActive) {
        return NextResponse.json(
          { error: "Không thể tự khóa tài khoản quản trị đang sử dụng." },
          { status: 400 }
        );
      }
      updates.isActive = body.isActive;
    }

    if (body.adminNote !== undefined) {
      updates.adminNote = body.adminNote?.trim() || null;
    }

    if (body.resetPassword && body.resetPassword.length >= 6) {
      updates.passwordHash = hashPassword(body.resetPassword);
    }

    await db
      .update(schema.users)
      .set(updates)
      .where(eq(schema.users.id, id));

    let kickedSessions = 0;
    if (body.revokeSessions || body.isActive === false || body.resetPassword) {
      await revokeAllUserSessions(id, "ADMIN_REVOKE");
    } else if (updates.maxDevices !== undefined) {
      kickedSessions = await enforceDeviceLimitForUser(id, updates.maxDevices);
    }

    await logUsage(auth.user.id, "ADMIN_UPDATE_USER", {
      targetUserId: id,
      targetEmail: target.email,
      plan: updates.plan ?? target.plan,
      addDays: body.addDays ?? null,
      maxDevices: updates.maxDevices ?? target.maxDevices,
      kickedSessions,
      isActive: updates.isActive ?? target.isActive,
    });

    return NextResponse.json({ ok: true, kickedSessions });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Cập nhật người dùng thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
