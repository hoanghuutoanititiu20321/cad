import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireApiAuth } from "@/lib/auth/session";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const db = await getDb();
  const [row] = await db
    .select()
    .from(schema.savedPatterns)
    .where(
      and(
        eq(schema.savedPatterns.id, id),
        eq(schema.savedPatterns.userId, auth.user.id)
      )
    )
    .limit(1);

  if (!row) {
    return NextResponse.json(
      { error: "Không tìm thấy bản rập đã lưu." },
      { status: 404 }
    );
  }

  return NextResponse.json({
    pattern: {
      id: row.id,
      name: row.name,
      templateId: row.templateId,
      baseSize: row.baseSize,
      sizeList: row.sizeList,
      params: row.params,
      gradingOverrides: row.gradingOverrides,
      customDigitized: row.customDigitized,
      note: row.note,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    },
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const body = (await request.json()) as { name?: string; note?: string };
  const name = (body.name ?? "").trim();
  if (name.length < 1 || name.length > 120) {
    return NextResponse.json(
      { error: "Tên rập không hợp lệ." },
      { status: 400 }
    );
  }

  const db = await getDb();
  const [updated] = await db
    .update(schema.savedPatterns)
    .set({
      name,
      note: body.note !== undefined ? body.note.trim() || null : undefined,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(schema.savedPatterns.id, id),
        eq(schema.savedPatterns.userId, auth.user.id)
      )
    )
    .returning();

  if (!updated) {
    return NextResponse.json(
      { error: "Không tìm thấy bản rập." },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true, name: updated.name });
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const { id } = await context.params;
  const db = await getDb();
  const deleted = await db
    .delete(schema.savedPatterns)
    .where(
      and(
        eq(schema.savedPatterns.id, id),
        eq(schema.savedPatterns.userId, auth.user.id)
      )
    )
    .returning({ id: schema.savedPatterns.id });

  if (deleted.length === 0) {
    return NextResponse.json(
      { error: "Không tìm thấy bản rập." },
      { status: 404 }
    );
  }

  return NextResponse.json({ ok: true });
}
