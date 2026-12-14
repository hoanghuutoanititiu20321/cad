import { NextResponse } from "next/server";
import { logUsage } from "@/lib/db";
import { requireApiPro } from "@/lib/auth/session";

export async function POST(request: Request) {
  const auth = await requireApiPro();
  if (!auth.ok) {
    return NextResponse.json(
      { error: auth.error, code: auth.code },
      { status: auth.status }
    );
  }

  try {
    const body = (await request.json().catch(() => ({}))) as {
      format?: string;
      styleCode?: string;
      fabricWidthCm?: number;
      pieceCount?: number;
    };

    await logUsage(auth.user.id, "EXPORT_MARKER", {
      format: body.format ?? "unknown",
      styleCode: body.styleCode ?? "",
      fabricWidthCm: body.fabricWidthCm ?? 0,
      pieceCount: body.pieceCount ?? 0,
    });

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: true });
  }
}
