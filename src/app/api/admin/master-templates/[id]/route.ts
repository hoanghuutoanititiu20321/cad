import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { requireApiAdmin } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import type {
  MasterSpecField,
  MasterTemplateRecord,
  StoredMasterPiece,
} from "@/lib/cad/masterTemplateEngine";
import type { ImportedSpecRow } from "@/lib/cad/specAudit";

export async function GET(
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
    const [row] = await db
      .select()
      .from(schema.masterTemplates)
      .where(eq(schema.masterTemplates.id, id))
      .limit(1);

    if (!row) {
      return NextResponse.json(
        { error: "Không tìm thấy mẫu rập gốc." },
        { status: 404 }
      );
    }

    const template: MasterTemplateRecord = {
      id: row.id,
      code: row.code,
      name: row.name,
      englishName: row.englishName,
      category: row.category,
      description: row.description,
      baseSize: row.baseSize,
      sizes: Array.isArray(row.sizes) ? row.sizes : [row.baseSize],
      specFields: (row.specFields ?? []) as unknown as MasterSpecField[],
      dxfPiecesBySize: (row.dxfPiecesBySize ?? {}) as unknown as Record<
        string,
        StoredMasterPiece[]
      >,
      specTableRows: (row.specTableRows ?? null) as unknown as ImportedSpecRow[] | null,
      previewImageUrl: row.previewImageUrl ?? null,
      accessTier: row.accessTier === "FREE" ? "FREE" : "PRO",
      isPublished: row.isPublished,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };

    return NextResponse.json({ template });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể tải chi tiết rập gốc.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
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
    const body = (await request.json()) as {
      code?: string;
      name?: string;
      englishName?: string;
      category?: string;
      description?: string;
      baseSize?: string;
      sizes?: string[];
      specFields?: Record<string, unknown>[];
      dxfPiecesBySize?: Record<string, unknown[]>;
      specTableRows?: Record<string, unknown>[] | null;
      previewImageUrl?: string | null;
      accessTier?: "FREE" | "PRO";
      isPublished?: boolean;
    };

    const db = await getDb();
    const patch: Record<string, unknown> = { updatedAt: new Date() };
    if (body.code !== undefined) patch.code = body.code.trim().toUpperCase();
    if (body.name !== undefined) patch.name = body.name.trim();
    if (body.englishName !== undefined) patch.englishName = body.englishName.trim();
    if (body.category !== undefined) patch.category = body.category.trim();
    if (body.description !== undefined) patch.description = body.description.trim();
    if (body.baseSize !== undefined) patch.baseSize = body.baseSize.trim();
    if (Array.isArray(body.sizes)) patch.sizes = body.sizes;
    if (Array.isArray(body.specFields)) patch.specFields = body.specFields;
    if (body.dxfPiecesBySize && Object.keys(body.dxfPiecesBySize).length > 0) {
      patch.dxfPiecesBySize = body.dxfPiecesBySize;
    }
    if (body.specTableRows !== undefined) patch.specTableRows = body.specTableRows;
    if (body.previewImageUrl !== undefined) patch.previewImageUrl = body.previewImageUrl;
    if (body.accessTier === "FREE" || body.accessTier === "PRO") {
      patch.accessTier = body.accessTier;
    }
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
