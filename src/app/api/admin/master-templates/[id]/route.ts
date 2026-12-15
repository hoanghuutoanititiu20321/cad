import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { requireApiAdmin } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";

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
    const body = (await request.json()) as {
      code?: string;
      name?: string;
      englishName?: string;
      category?: string;
      description?: string;
      specFields?: Record<string, unknown>[];
      isPublished?: boolean;
    };

    const db = await getDb();
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (body.code !== undefined) patch.code = body.code.trim().toUpperCase();
    if (body.name !== undefined) patch.name = body.name.trim();
    if (body.englishName !== undefined) patch.englishName = body.englishName.trim();
    if (body.category !== undefined) patch.category = body.category.trim();
    if (body.description !== undefined) patch.description = body.description.trim();
    if (Array.isArray(body.specFields)) patch.specFields = body.specFields;
    if (typeof body.isPublished === "boolean") patch.isPublished = body.isPublished;

    await db
      .update(schema.masterTemplates)
      .set(patch)
      .where(eq(schema.masterTemplates.id, id));

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Cập nhật rập gốc thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const { id } = await context.params;
    const db = await getDb();
    await db
      .delete(schema.masterTemplates)
      .where(eq(schema.masterTemplates.id, id));

    return NextResponse.json({ ok: true });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Xóa rập gốc thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
