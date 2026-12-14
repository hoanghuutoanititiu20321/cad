import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import type { PlanTier } from "@/lib/auth/plans";
import {
  enforceDeviceLimitForUser,
  requireApiAdmin,
} from "@/lib/auth/session";

interface HandleUpgradeRequestBody {
  action?: "APPROVE" | "REJECT";
  plan?: "PRO" | "STUDIO";
  durationDays?: number;
  maxDevices?: number;
  adminNote?: string;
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
    const body = (await request.json()) as HandleUpgradeRequestBody;
    const db = await getDb();

    const [reqRow] = await db
      .select()
      .from(schema.upgradeRequests)
      .where(eq(schema.upgradeRequests.id, id))
      .limit(1);

    if (!reqRow) {
      return NextResponse.json(
        { error: "Không tìm thấy yêu cầu nâng cấp." },
        { status: 404 }
      );
    }

    const now = new Date();
    if (body.action === "REJECT") {
      await db
        .update(schema.upgradeRequests)
        .set({
          status: "REJECTED",
          adminNote: body.adminNote?.trim() || null,
          handledBy: auth.user.id,
          handledAt: now,
        })
        .where(eq(schema.upgradeRequests.id, id));

      return NextResponse.json({ ok: true });
    }

    // APPROVE & activate plan on user
    const targetPlan: PlanTier =
      body.plan === "STUDIO" || body.plan === "PRO"
        ? body.plan
        : reqRow.requestedPlan;
    const durationDays = Math.max(
      1,
      Number(body.durationDays ?? reqRow.requestedDurationDays ?? 30)
    );

    const [user] = await db
      .select()
      .from(schema.users)
      .where(eq(schema.users.id, reqRow.userId))
      .limit(1);

    if (!user) {
      return NextResponse.json(
        { error: "Không tìm thấy tài khoản gắn với yêu cầu này." },
        { status: 404 }
      );
    }

    const baseTime =
      user.planExpiresAt && user.planExpiresAt.getTime() > now.getTime()
        ? user.planExpiresAt.getTime()
        : now.getTime();
    const nextExpiresAt = new Date(
      baseTime + durationDays * 24 * 60 * 60 * 1000
    );
    const nextMaxDevices =
      typeof body.maxDevices === "number"
        ? Math.max(1, Math.min(20, Math.round(body.maxDevices)))
        : targetPlan === "STUDIO"
          ? Math.max(3, user.maxDevices)
          : Math.max(1, user.maxDevices);

    await db
      .update(schema.users)
      .set({
        plan: targetPlan,
        planExpiresAt: nextExpiresAt,
        maxDevices: nextMaxDevices,
        updatedAt: now,
      })
      .where(eq(schema.users.id, user.id));

    await enforceDeviceLimitForUser(user.id, nextMaxDevices);

    await db
      .update(schema.upgradeRequests)
      .set({
        status: "APPROVED",
        adminNote: body.adminNote?.trim() || null,
        handledBy: auth.user.id,
        handledAt: now,
      })
      .where(eq(schema.upgradeRequests.id, id));

    await logUsage(auth.user.id, "UPGRADE_APPROVED", {
      targetUserId: user.id,
      targetEmail: user.email,
      plan: targetPlan,
      durationDays,
    });

    return NextResponse.json({
      ok: true,
      planExpiresAt: nextExpiresAt.toISOString(),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Xử lý yêu cầu thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
