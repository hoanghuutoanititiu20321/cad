import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireApiAdmin } from "@/lib/auth/session";

export async function GET() {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = await getDb();
  const rows = await db
    .select({
      id: schema.upgradeRequests.id,
      userId: schema.upgradeRequests.userId,
      requestedPlan: schema.upgradeRequests.requestedPlan,
      requestedDurationDays: schema.upgradeRequests.requestedDurationDays,
      contactPhone: schema.upgradeRequests.contactPhone,
      message: schema.upgradeRequests.message,
      status: schema.upgradeRequests.status,
      adminNote: schema.upgradeRequests.adminNote,
      handledAt: schema.upgradeRequests.handledAt,
      createdAt: schema.upgradeRequests.createdAt,
      userEmail: schema.users.email,
      userName: schema.users.fullName,
      userPhone: schema.users.phone,
      currentPlan: schema.users.plan,
      currentExpiresAt: schema.users.planExpiresAt,
    })
    .from(schema.upgradeRequests)
    .innerJoin(schema.users, eq(schema.upgradeRequests.userId, schema.users.id))
    .orderBy(desc(schema.upgradeRequests.createdAt))
    .limit(100);

  return NextResponse.json({
    requests: rows.map((r) => ({
      ...r,
      handledAt: r.handledAt ? r.handledAt.toISOString() : null,
      createdAt: r.createdAt.toISOString(),
      currentExpiresAt: r.currentExpiresAt
        ? r.currentExpiresAt.toISOString()
        : null,
    })),
  });
}
