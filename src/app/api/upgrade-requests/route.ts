import { NextResponse } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { getDb, logUsage, schema } from "@/lib/db";
import { generateId } from "@/lib/auth/crypto";
import { requireApiAuth } from "@/lib/auth/session";

interface CreateUpgradeRequestBody {
  requestedPlan?: "PRO" | "STUDIO";
  requestedDurationDays?: number;
  contactPhone?: string;
  message?: string;
}

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = await getDb();
  const rows = await db
    .select()
    .from(schema.upgradeRequests)
    .where(eq(schema.upgradeRequests.userId, auth.user.id))
    .orderBy(desc(schema.upgradeRequests.createdAt))
    .limit(10);

  return NextResponse.json({
    requests: rows.map((r) => ({
      id: r.id,
      requestedPlan: r.requestedPlan,
      requestedDurationDays: r.requestedDurationDays,
      contactPhone: r.contactPhone,
      message: r.message,
      status: r.status,
      handledAt: r.handledAt ? r.handledAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
    })),
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as CreateUpgradeRequestBody;
    const requestedPlan: "PRO" | "STUDIO" =
      body.requestedPlan === "STUDIO" ? "STUDIO" : "PRO";
    const allowedDurations = [30, 90, 180, 365];
    const requestedDurationDays = allowedDurations.includes(
      Number(body.requestedDurationDays)
    )
      ? Number(body.requestedDurationDays)
      : 30;
    const contactPhone = (body.contactPhone ?? auth.user.phone ?? "").trim();
    const message = (body.message ?? "").trim().slice(0, 500);

    const db = await getDb();

    // If user already has a PENDING request, update it cleanly instead of duplicating
    const pending = await db
      .select()
      .from(schema.upgradeRequests)
      .where(
        and(
          eq(schema.upgradeRequests.userId, auth.user.id),
          eq(schema.upgradeRequests.status, "PENDING")
        )
      )
      .limit(1);

    if (pending.length > 0) {
      const [updated] = await db
        .update(schema.upgradeRequests)
        .set({
          requestedPlan,
          requestedDurationDays,
          contactPhone: contactPhone || null,
          message: message || null,
        })
        .where(eq(schema.upgradeRequests.id, pending[0].id))
        .returning();

      return NextResponse.json({
        request: {
          id: updated.id,
          requestedPlan: updated.requestedPlan,
          requestedDurationDays: updated.requestedDurationDays,
          status: updated.status,
          createdAt: updated.createdAt.toISOString(),
        },
        updatedExisting: true,
      });
    }

    const [created] = await db
      .insert(schema.upgradeRequests)
      .values({
        id: generateId("req"),
        userId: auth.user.id,
        requestedPlan,
        requestedDurationDays,
        contactPhone: contactPhone || null,
        message: message || null,
        status: "PENDING",
      })
      .returning();

    await logUsage(auth.user.id, "UPGRADE_REQUEST", {
      requestedPlan,
      requestedDurationDays,
    });

    return NextResponse.json(
      {
        request: {
          id: created.id,
          requestedPlan: created.requestedPlan,
          requestedDurationDays: created.requestedDurationDays,
          status: created.status,
          createdAt: created.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Không thể gửi yêu cầu nâng cấp lúc này.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
