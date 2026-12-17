import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getAuthContext } from "@/lib/auth/session";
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

    if (!row.isPublished) {
      const auth = await getAuthContext();
      if (!auth.user || auth.user.role !== "ADMIN") {
        return NextResponse.json(
          { error: "Mẫu rập gốc này hiện đang ở chế độ nháp." },
          { status: 403 }
        );
      }
    }

    const accessTier = row.accessTier === "FREE" ? "FREE" : "PRO";
    if (accessTier === "PRO") {
      const auth = await getAuthContext();
      const canUsePro =
        auth.user &&
        (auth.user.role === "ADMIN" ||
          auth.user.effectivePlan === "PRO" ||
          auth.user.effectivePlan === "STUDIO");
      if (!canUsePro) {
        return NextResponse.json(
          {
            error:
              "Mẫu rập gốc này thuộc Gói Chuyên nghiệp (Pro). Vui lòng liên hệ đội ngũ FormCAD để nâng cấp gói.",
            code: "PRO_REQUIRED",
          },
          { status: 403 }
        );
      }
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
      accessTier,
      isPublished: row.isPublished,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };

    return NextResponse.json({ template });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể tải mẫu rập gốc.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
