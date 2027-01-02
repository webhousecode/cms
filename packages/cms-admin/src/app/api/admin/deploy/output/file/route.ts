/**
 * Deploy output browser — read a single file's bytes.
 *
 * GET /api/admin/deploy/output/file?path=<rel>&site=<id>
 *   - returns the file bytes with proper Content-Type
 *   - 404 if not found, 400 if path escapes deploy root
 *
 * Used for in-browser preview (HTML in iframe, images inline).
 */
import { NextResponse, type NextRequest } from "next/server";
import { getSiteRole } from "@/lib/require-role";
import { withSiteContext } from "@/lib/site-context";
import { loadRegistry, findSiteOrgId } from "@/lib/site-registry";
import { readFile } from "@/lib/deploy/output-browser";
import { getServerTSafe } from "@/i18n/server";

async function resolveOrgForSite(siteId: string): Promise<{ orgId: string; siteId: string } | null> {
  const registry = await loadRegistry();
  if (!registry) return null;
  const orgId = findSiteOrgId(registry, siteId); // F208: ambiguous → null
  if (orgId) return { orgId, siteId };
  return null;
}

export async function GET(req: NextRequest): Promise<Response> {
  const t = await getServerTSafe();
  const role = await getSiteRole();
  if (!role) return NextResponse.json({ error: t("errAdmin.common.unauthorizedLower") }, { status: 401 });

  const rel = req.nextUrl.searchParams.get("path");
  if (!rel) return NextResponse.json({ error: t("errAdmin.deploy.pathParamRequired") }, { status: 400 });

  const overrideSite = req.nextUrl.searchParams.get("site");

  const run = async (): Promise<Response> => {
    try {
      const result = await readFile(rel);
      if (!result) return NextResponse.json({ error: t("errAdmin.deploy.fileNotFound") }, { status: 404 });
      return new Response(new Uint8Array(result.buffer), {
        headers: {
          "Content-Type": result.mime,
          "Content-Length": String(result.sizeBytes),
          // Sandboxed preview — short cache; stats refresh after each deploy
          "Cache-Control": "private, max-age=10",
          // Security W53 M6 — built HTML/SVG carries site content; it must not run as the admin origin.
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups", // i18n-ignore: HTTP header value
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const status = msg.includes("escapes deploy root") ? 400 : msg.includes("too large") ? 413 : 500;
      return NextResponse.json({ error: msg }, { status });
    }
  };

  if (overrideSite) {
    const ctx = await resolveOrgForSite(overrideSite);
    if (!ctx) return NextResponse.json({ error: t("errAdmin.deploy.siteNotFoundLower", { site: overrideSite }) }, { status: 404 });
    return withSiteContext(ctx, run);
  }
  return run();
}
