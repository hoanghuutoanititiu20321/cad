import { NextResponse } from "next/server";
import { desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { generateId } from "@/lib/auth/crypto";
import { getMaxSavedPatterns } from "@/lib/auth/plans";
import { requireApiAuth } from "@/lib/auth/session";

const MAX_PATTERN_PAYLOAD_BYTES = 3 * 1024 * 1024; // 3 MB guard

interface SavePatternBody {
  id?: string;
  name?: string;
  templateId?: string;
  baseSize?: string;
  sizeList?: string[];
  params?: Record<string, unknown>;
  gradingOverrides?: Record<string, unknown>;
  customDigitized?: Record<string, unknown> | null;
  note?: string;
}

export async function GET() {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const db = await getDb();
  const rows = await db
    .select({
      id: schema.savedPatterns.id,
      name: schema.savedPatterns.name,
      templateId: schema.savedPatterns.templateId,
      baseSize: schema.savedPatterns.baseSize,
      sizeList: schema.savedPatterns.sizeList,
      note: schema.savedPatterns.note,
      hasCustomDigitized: sql<boolean>`${schema.savedPatterns.customDigitized} IS NOT NULL`,
      createdAt: schema.savedPatterns.createdAt,
      updatedAt: schema.savedPatterns.updatedAt,
    })
    .from(schema.savedPatterns)
    .where(eq(schema.savedPatterns.userId, auth.user.id))
    .orderBy(desc(schema.savedPatterns.updatedAt));

  return NextResponse.json({
    patterns: rows.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    })),
    limit: getMaxSavedPatterns(auth.user),
  });
}

export async function POST(request: Request) {
  const auth = await requireApiAuth();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const rawText = await request.text();
    if (Buffer.byteLength(rawText, "utf8") > MAX_PATTERN_PAYLOAD_BYTES) {
      return NextResponse.json(
        { error: "Dữ liệu rập quá lớn (tối đa 3 MB)." },
        { status: 413 }
      );
    }

    const body = JSON.parse(rawText) as SavePatternBody;
    const name = (body.name ?? "").trim();
    const templateId = (body.templateId ?? "circle-skirt").trim();
    const baseSize = (body.baseSize ?? "M").trim();
    const sizeList =
      Array.isArray(body.sizeList) && body.sizeList.length > 0
        ? body.sizeList.map((s) => String(s))
        : ["S", "M", "L", "XL"];

    if (name.length < 1 || name.length > 120) {
      return NextResponse.json(
        { error: "Vui lòng nhập tên rập hợp lệ (1–120 ký tự)." },
        { status: 400 }
      );
    }

    const db = await getDb();
    const now = new Date();

    // Update existing pattern if id belongs to current user
    if (body.id) {
      const existing = await db
        .select({ id: schema.savedPatterns.id })
        .from(schema.savedPatterns)
        .where(eq(schema.savedPatterns.id, body.id))
        .limit(1);

      if (existing.length > 0) {
        const updatedRows = await db
          .update(schema.savedPatterns)
          .set({
            name,
            templateId,
            baseSize,
            sizeList,
            params: body.params ?? {},
            gradingOverrides: body.gradingOverrides ?? {},
            customDigitized: body.customDigitized ?? null,
            note: body.note?.trim() || null,
            updatedAt: now,
          })
          .where(eq(schema.savedPatterns.id, body.id))
          .returning();

        const updated = updatedRows[0];
        if (updated && updated.userId === auth.user.id) {
          return NextResponse.json({
            pattern: {
              id: updated.id,
              name: updated.name,
              templateId: updated.templateId,
              updatedAt: updated.updatedAt.toISOString(),
            },
          });
        }
      }
    }

    // Check saved pattern limit for user's tier
    const maxAllowed = getMaxSavedPatterns(auth.user);
    const currentRows = await db
      .select({ id: schema.savedPatterns.id })
      .from(schema.savedPatterns)
      .where(eq(schema.savedPatterns.userId, auth.user.id));

    if (currentRows.length >= maxAllowed) {
      return NextResponse.json(
        {
          error: `Tài khoản của bạn đã đạt giới hạn lưu ${maxAllowed} bản rập trên Cloud. Vui lòng xóa bớt hoặc liên hệ nâng cấp gói Pro để lưu trữ nhiều hơn.`,
          code: "LIMIT_REACHED",
        },
        { status: 403 }
      );
    }

    const newId = generateId("pat");
    const [created] = await db
      .insert(schema.savedPatterns)
      .values({
        id: newId,
        userId: auth.user.id,
        name,
        templateId,
        baseSize,
        sizeList,
        params: body.params ?? {},
        gradingOverrides: body.gradingOverrides ?? {},
        customDigitized: body.customDigitized ?? null,
        note: body.note?.trim() || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return NextResponse.json(
      {
        pattern: {
          id: created.id,
          name: created.name,
          templateId: created.templateId,
          updatedAt: created.updatedAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể lưu rập lên Cloud.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
