/**
 * GET /admin/switch/[slug]?next=<path>
 *
 * Stable, bookmarkable URL for switching the active site. Looks up the
 * site by its `id` (which is already URL-safe in the registry) and sets
 * the `cms-active-org` + `cms-active-site` cookies, then redirects to
 * the `?next=` path (or `/admin` if omitted).
 *
 * Distinct from /admin/goto/[id] which resolves a SHORT-LINK to a
 * specific stored URL — this route is for ad-hoc switching by slug,
 * suitable for sharing between team members ("here, edit this on YOUR
 * account: https://webhouse.app/admin/switch/trail?next=/admin/content/posts").
 *
 * Slug = site.id, unique across the whole registry (F208). An ambiguous
 * or unknown slug returns to /admin with ?error=site-not-found.
 */
import { safeReturnTo } from "@/lib/safe-return";
import type { NextRequest } from "next/server";
import { redirectTo } from "@/lib/redirect";
import { loadRegistry, findSiteOrgId } from "@/lib/site-registry";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const next = req.nextUrl.searchParams.get("next") ?? "/admin";

  const registry = await loadRegistry();
  if (!registry) {
    return redirectTo("/admin?error=no-registry");
  }

  // F208 — site ids are globally unique; an ambiguous one resolves to nothing.
  const orgId = findSiteOrgId(registry, slug);
  const resolved = orgId ? { orgId, siteId: slug } : null;
  if (!resolved) {
    return redirectTo(`/admin?error=site-not-found&slug=${encodeURIComponent(slug)}`);
  }

  // Build target — only allow same-origin paths (defense against
  // open-redirect via crafted ?next=https://evil.com).
  const safeNext = safeReturnTo(next); // W53 L6: "/\\evil" parses as another origin

  const res = redirectTo(safeNext);
  const cookieOpts = {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax" as const,
  };
  res.cookies.set("cms-active-org", resolved.orgId, cookieOpts);
  res.cookies.set("cms-active-site", resolved.siteId, cookieOpts);
  return res;
}
