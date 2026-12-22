import { NextRequest, NextResponse } from "next/server";
import { getActiveOrgId, readOrgSettings, writeOrgSettings, type OrgSettings } from "@/lib/org-settings";
import { requireInstanceAdmin } from "@/lib/instance-admin";
import { getServerTSafe } from "@/i18n/server";

export async function GET() {
  // Security W52 H9 — these keys are inherited by every site in the org: admin on ONE site is not enough.
  const denied = await requireInstanceAdmin(); if (denied) return denied;
  const orgId = await getActiveOrgId();
  if (!orgId) return NextResponse.json({});
  const settings = await readOrgSettings();
  return NextResponse.json({ orgId, ...settings });
}

export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const denied = await requireInstanceAdmin(); if (denied) return denied;

  const orgId = await getActiveOrgId();
  if (!orgId) return NextResponse.json({ error: t("errAdmin.orgSettings.noActiveOrg") }, { status: 400 });

  const patch = (await request.json()) as Partial<OrgSettings>;
  const updated = await writeOrgSettings(orgId, patch);
  return NextResponse.json({ orgId, ...updated });
}
