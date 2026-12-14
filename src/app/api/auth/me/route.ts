import { NextResponse } from "next/server";
import { getContactSettings } from "@/lib/db";
import { clearSessionCookie, getAuthContext } from "@/lib/auth/session";

export async function GET() {
  try {
    const [ctx, contact] = await Promise.all([
      getAuthContext(),
      getContactSettings(),
    ]);

    if (ctx.kicked) {
      await clearSessionCookie();
    }

    return NextResponse.json(
      {
        user: ctx.user,
        sessionId: ctx.sessionId,
        kicked: ctx.kicked,
        kickedReason: ctx.kickedReason,
        contact,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Không thể kiểm tra phiên đăng nhập.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
