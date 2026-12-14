import { NextResponse } from "next/server";
import { getContactSettings, getDb, schema } from "@/lib/db";
import { requireApiAdmin } from "@/lib/auth/session";

export async function GET() {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const contact = await getContactSettings();
  return NextResponse.json({ contact });
}

export async function PATCH(request: Request) {
  const auth = await requireApiAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  try {
    const body = (await request.json()) as {
      contactName?: string;
      contactHotline?: string;
      contactZaloUrl?: string;
      upgradeInstruction?: string;
    };

    const db = await getDb();
    const now = new Date();
    const entries: Array<[string, string | undefined]> = [
      ["contact_name", body.contactName?.trim()],
      ["contact_hotline", body.contactHotline?.trim()],
      ["contact_zalo_url", body.contactZaloUrl?.trim()],
      ["upgrade_instruction", body.upgradeInstruction?.trim()],
    ];

    for (const [key, val] of entries) {
      if (val !== undefined) {
        await db
          .insert(schema.siteSettings)
          .values({ key, value: val, updatedAt: now })
          .onConflictDoUpdate({
            target: schema.siteSettings.key,
            set: { value: val, updatedAt: now },
          });
      }
    }

    const contact = await getContactSettings();
    return NextResponse.json({ ok: true, contact });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Lưu cấu hình thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
