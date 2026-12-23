import { NextResponse } from "next/server";
import { verifyCronSecret } from "@/lib/cron-auth";
import { notifySessions } from "@/lib/notify-sessions";
import { logError } from "@/lib/error-log";

export async function POST(request: Request) {
  if (!verifyCronSecret(request.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const result = await notifySessions();
    if (result.sent.length) console.log("[cron/notify] sent:", result.sent);
    if (result.errors.length) {
      await logError({ source: "cron/notify", severity: result.failed ? "error" : "warning", message: result.errors.join("; ") });
    }
    if (result.failed) return NextResponse.json({ ok: false, ...result }, { status: 500 });
    return NextResponse.json(result);
  } catch (err) {
    await logError({
      source: "cron/notify",
      severity: "error",
      message: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json({ ok: false, error: "Internal error" }, { status: 500 });
  }
}
