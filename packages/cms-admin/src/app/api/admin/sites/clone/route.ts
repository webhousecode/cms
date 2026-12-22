/**
 * POST /api/admin/sites/clone — Clone a filesystem-backed site.
 *
 * Body: { sourceSiteId, newName, targetOrgId? }
 *
 * Creates a complete copy of the source site's content, media, config,
 * and _data (with secrets stripped). Registers the new site in the
 * target org (defaults to source's org).
 *
 * Auth: instance admin only.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireInstanceAdmin } from "@/lib/instance-admin";
import { cloneSite } from "@/lib/site-clone";
import { getServerTSafe } from "@/i18n/server";

export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  // Security W52 K4 — the caller names ANY source site and ANY target org, and the copy carries
  // team.json: that is a registry-wide operation, so only the instance admin may do it.
  const denied = await requireInstanceAdmin();
  if (denied) return denied;

  try {
    const body = await request.json() as {
      sourceSiteId?: string;
      newName?: string;
      targetOrgId?: string;
    };

    if (!body.sourceSiteId || !body.newName) {
      return NextResponse.json(
        { error: t("errAdmin.sitesClone.fieldsRequired") },
        { status: 400 },
      );
    }

    const result = await cloneSite({
      sourceSiteId: body.sourceSiteId,
      newName: body.newName,
      targetOrgId: body.targetOrgId,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const message = err instanceof Error ? err.message : t("errAdmin.sitesClone.failed");
    console.error("[sites/clone]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
