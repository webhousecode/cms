import { requirePermission } from "@/lib/permissions";
import { NextRequest, NextResponse } from "next/server";
import { loadRegistry, saveRegistry, findSite } from "@/lib/site-registry";
import { sendTestPing, readRevalidationLog } from "@/lib/revalidation";
import { cookies } from "next/headers";
import { denyViewers } from "@/lib/require-role";
import { getServerTSafe } from "@/i18n/server";

/**
 * GET /api/cms/revalidation — get revalidation settings + recent log for active site
 */
export async function GET() {
  const t = await getServerTSafe();
  const site = await getActiveSite();
  if (!site) return NextResponse.json({ error: t("errCms.revalidation.noActiveSite") }, { status: 404 });

  const log = await readRevalidationLog();

  return NextResponse.json({
    adapter: site.adapter ?? "filesystem",
    revalidateUrl: site.revalidateUrl ?? "",
    // Security W53 H3 — whoever holds this can push content to the live site.
    revalidateSecret: (await requirePermission("settings.edit")) ? "" : (site.revalidateSecret ?? ""),
    log,
  });
}

/**
 * POST /api/cms/revalidation — update revalidation settings for active site
 */
export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const denied = await denyViewers(); if (denied) return denied;
  const body = await request.json() as {
    action?: "test-ping" | "save";
    revalidateUrl?: string;
    revalidateSecret?: string;
  };

  const registry = await loadRegistry();
  if (!registry) return NextResponse.json({ error: t("errCms.shared.noRegistry") }, { status: 400 });

  const cookieStore = await cookies();
  const orgId = cookieStore.get("cms-active-org")?.value ?? registry.defaultOrgId;
  const siteId = cookieStore.get("cms-active-site")?.value ?? registry.defaultSiteId;
  const site = findSite(registry, orgId, siteId);
  if (!site) return NextResponse.json({ error: t("errCms.shared.siteNotFound") }, { status: 404 });

  if (body.action === "test-ping") {
    const result = await sendTestPing(site);
    return NextResponse.json(result);
  }

  // Save revalidation settings
  if (body.revalidateUrl !== undefined) site.revalidateUrl = body.revalidateUrl || undefined;
  if (body.revalidateSecret !== undefined) site.revalidateSecret = body.revalidateSecret || undefined;

  await saveRegistry(registry);
  return NextResponse.json({ ok: true, revalidateUrl: site.revalidateUrl ?? "", revalidateSecret: site.revalidateSecret ?? "" });
}

// ─── Helper ─────────────────────────────────────────────

async function getActiveSite() {
  const registry = await loadRegistry();
  if (!registry) return null;
  const cookieStore = await cookies();
  const orgId = cookieStore.get("cms-active-org")?.value ?? registry.defaultOrgId;
  const siteId = cookieStore.get("cms-active-site")?.value ?? registry.defaultSiteId;
  return findSite(registry, orgId, siteId);
}
