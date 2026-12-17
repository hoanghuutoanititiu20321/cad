import { NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { generateId } from "@/lib/auth/crypto";
import { requireApiAdmin } from "@/lib/auth/session";
import { getDb, schema } from "@/lib/db";
import {
  buildMasterPreviewPolys,
  type MasterSpecField,
  type MasterTemplateSummary,
  type StoredMasterPiece,
} from "@/lib/cad/masterTemplateEngine";

export async function GET() {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const db = await getDb();
    const rows = await db
      .select()
      .from(schema.masterTemplates)
      .orderBy(desc(schema.masterTemplates.createdAt));

    const templates: MasterTemplateSummary[] = rows.map((r) => {
      const piecesBySize = (r.dxfPiecesBySize ?? {}) as Record<string, StoredMasterPiece[]>;
      const baseList =
        piecesBySize[r.baseSize] ?? Object.values(piecesBySize)[0] ?? [];
      return {
        id: r.id,
        code: r.code,
        name: r.name,
        englishName: r.englishName,
        category: r.category,
        description: r.description,
        baseSize: r.baseSize,
        sizes: Array.isArray(r.sizes) ? r.sizes : [r.baseSize],
        pieceCount: baseList.length,
        specCount: Array.isArray(r.specFields) ? r.specFields.length : 0,
        previewImageUrl: r.previewImageUrl ?? null,
        accessTier: r.accessTier === "FREE" ? "FREE" : "PRO",
        isPublished: r.isPublished,
        previewPolys: buildMasterPreviewPolys(piecesBySize, r.baseSize),
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      };
    });

    return NextResponse.json({ templates });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể tải danh sách rập gốc.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as {
      code?: string;
      name?: string;
      englishName?: string;
      category?: string;
      description?: string;
      baseSize?: string;
      sizes?: string[];
      specFields?: MasterSpecField[];
      dxfPiecesBySize?: Record<string, StoredMasterPiece[]>;
      specTableRows?: Record<string, unknown>[] | null;
      previewImageUrl?: string | null;
      accessTier?: "FREE" | "PRO";
      isPublished?: boolean;
    };

    const code = (body.code ?? "").trim().toUpperCase();
    const name = (body.name ?? "").trim();
    if (!code || !name) {
      return NextResponse.json(
        { error: "Vui lòng nhập Mã hàng và Tên mẫu rập gốc." },
        { status: 400 }
      );
    }

    const piecesBySize = body.dxfPiecesBySize ?? {};
    const sizeKeys = Object.keys(piecesBySize);
    if (sizeKeys.length === 0) {
      return NextResponse.json(
        { error: "Chưa có dữ liệu hình học rập (.DXF) hợp lệ." },
        { status: 400 }
      );
    }

    const sizes =
      Array.isArray(body.sizes) && body.sizes.length > 0 ? body.sizes : sizeKeys;
    const baseSize = (body.baseSize ?? sizes[0] ?? "M").trim();
    const specFields = Array.isArray(body.specFields) ? body.specFields : [];

    const db = await getDb();
    const id = generateId("mst");
    const now = new Date();

    await db.insert(schema.masterTemplates).values({
      id,
      code,
      name,
      englishName: (body.englishName ?? `Master Block — ${code}`).trim(),
      category: (body.category ?? "Áo & Khoác").trim(),
      description: (body.description ?? "").trim(),
      baseSize,
      sizes,
      specFields: specFields as unknown as Record<string, unknown>[],
      dxfPiecesBySize: piecesBySize as unknown as Record<string, unknown[]>,
      specTableRows: body.specTableRows ?? null,
      previewImageUrl: body.previewImageUrl ?? null,
      accessTier: body.accessTier === "FREE" ? "FREE" : "PRO",
      isPublished: body.isPublished ?? true,
      createdBy: auth.user.id,
      createdAt: now,
      updatedAt: now,
    });

    const baseList = piecesBySize[baseSize] ?? Object.values(piecesBySize)[0] ?? [];
    const summary: MasterTemplateSummary = {
      id,
      code,
      name,
      englishName: (body.englishName ?? `Master Block — ${code}`).trim(),
      category: (body.category ?? "Áo & Khoác").trim(),
      description: (body.description ?? "").trim(),
      baseSize,
      sizes,
      pieceCount: baseList.length,
      specCount: specFields.length,
      previewImageUrl: body.previewImageUrl ?? null,
      accessTier: body.accessTier === "FREE" ? "FREE" : "PRO",
      isPublished: body.isPublished ?? true,
      previewPolys: buildMasterPreviewPolys(piecesBySize, baseSize),
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };

    return NextResponse.json({ ok: true, template: summary }, { status: 201 });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Lưu rập gốc thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
