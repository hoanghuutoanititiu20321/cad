import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import {
  buildMasterPreviewPolys,
  type MasterTemplateSummary,
  type StoredMasterPiece,
} from "@/lib/cad/masterTemplateEngine";

export async function GET() {
  try {
    const db = await getDb();
    const rows = await db
      .select()
      .from(schema.masterTemplates)
      .where(eq(schema.masterTemplates.isPublished, true))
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
      error instanceof Error ? error.message : "Không thể tải kho rập gốc.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
