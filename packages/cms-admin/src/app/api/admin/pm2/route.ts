import { NextRequest, NextResponse } from "next/server";
import { requireInstanceAdmin } from "@/lib/instance-admin";
import { execFileSync } from "child_process";
import { getServerTSafe } from "@/i18n/server";

/**
 * DEV ONLY — PM2 server control for CMS-managed sites.
 *
 * GET  /api/admin/pm2           → list all PM2 processes with status/port
 * POST /api/admin/pm2           → start or stop a named process
 *
 * Gated behind NODE_ENV !== "production" so it never runs in prod.
 */

function isDev() {
  return process.env.NODE_ENV !== "production";
}

function pm2Bin(): string {
  // pm2 is installed globally or via pnpm — find it
  try {
    return execFileSync("which", ["pm2"], { encoding: "utf-8" }).trim();
  } catch {
    return "pm2";
  }
}

export async function GET() {
  const t = await getServerTSafe();
  if (!isDev()) return NextResponse.json({ error: t("errAdmin.pm2.notInProduction") }, { status: 404 });

  try {
    const raw = execFileSync(pm2Bin(), ["jlist"], { encoding: "utf-8", timeout: 5000 });
    const apps = JSON.parse(raw) as Array<{
      name: string;
      pm_id: number;
      pm2_env: { status: string; env?: { PORT?: string }; args?: string | string[] };
    }>;
    const processes = apps.map((a) => {
      // Try PORT env var first, then parse port from args (--port N, -p N, :PORT patterns)
      let port = a.pm2_env.env?.PORT ?? null;
      if (!port) {
        const args = Array.isArray(a.pm2_env.args) ? a.pm2_env.args.join(" ") : (a.pm2_env.args ?? "");
        const m = args.match(/(?:--(?:\w+\.)*port[=\s]+|(?:^|\s)-p\s+|:)(\d{4,5})/);
        if (m) port = m[1];
      }
      return { name: a.name, pmId: a.pm_id, status: a.pm2_env.status, port };
    });
    return NextResponse.json({ processes });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : t("errAdmin.pm2.error") }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const t = await getServerTSafe();
  if (!isDev()) return NextResponse.json({ error: t("errAdmin.pm2.notInProduction") }, { status: 404 });
  const denied = await requireInstanceAdmin(); if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { name?: string; action?: "start" | "stop" | "restart" };
  if (!body.name || !body.action) {
    return NextResponse.json({ error: t("errAdmin.pm2.nameActionRequired") }, { status: 400 });
  }
  if (!["start", "stop", "restart"].includes(body.action)) {
    return NextResponse.json({ error: t("errAdmin.pm2.invalidAction") }, { status: 400 });
  }

  // Safety: never touch cms-admin itself
  if (body.name === "cms-admin") {
    return NextResponse.json({ error: t("errAdmin.pm2.cannotControlSelf") }, { status: 403 });
  }

  try {
    execFileSync(pm2Bin(), [body.action, body.name], { encoding: "utf-8", timeout: 10000 });
    // Fetch fresh status
    const raw = execFileSync(pm2Bin(), ["jlist"], { encoding: "utf-8", timeout: 5000 });
    const apps = JSON.parse(raw) as Array<{ name: string; pm2_env: { status: string } }>;
    const proc = apps.find((a) => a.name === body.name);
    return NextResponse.json({ ok: true, status: proc?.pm2_env.status ?? "unknown" });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : t("errAdmin.pm2.error") }, { status: 500 });
  }
}
