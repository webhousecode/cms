import { NextRequest, NextResponse } from "next/server";
import { getSitePathsFor } from "@/lib/site-paths";
import { signPreviewToken, verifyPreviewToken } from "@/lib/preview-token";
import { FilesystemMediaAdapter } from "@/lib/media/filesystem";
import { getServerTSafe } from "@/i18n/server";

export { signMobileUploadUrl };

const MIME: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png",
  gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  avif: "image/avif",
};

/** Generate a signed URL for serving an uploaded file to mobile (1hr TTL). */
function signMobileUploadUrl(
  baseUrl: string,
  orgId: string,
  siteId: string,
  filePath: string,
): string {
  const cleanPath = filePath.replace(/^\/uploads\//, "");
  const payload = `mobile-upload:${orgId}/${siteId}/${cleanPath}`; // i18n-ignore: HMAC payload
  const tok = signPreviewToken(payload);
  const params = new URLSearchParams({ orgId, siteId, path: cleanPath, tok });
  return `${baseUrl}/api/mobile/uploads?${params.toString()}`; // i18n-ignore: URL
}

/**
 * GET /api/mobile/uploads?orgId=...&siteId=...&path=photo.jpg&tok=...
 *
 * Serve uploaded files for mobile — authenticated via HMAC-signed token.
 * No JWT in URL, no cookies. Token is generated server-side with 1hr TTL.
 */
export async function GET(req: NextRequest) {
  const orgId = req.nextUrl.searchParams.get("orgId");
  const siteId = req.nextUrl.searchParams.get("siteId");
  const filePath = req.nextUrl.searchParams.get("path");
  const tok = req.nextUrl.searchParams.get("tok");

  if (!orgId || !siteId || !filePath) {
    return NextResponse.json({ error: (await getServerTSafe())("errApi.common.missingParams") }, { status: 400 });
  }

  // Auth: accept signed token OR Bearer JWT (so ImageField can fetch directly)
  if (tok) {
    const payload = `mobile-upload:${orgId}/${siteId}/${filePath}`; // i18n-ignore: HMAC payload
    if (!verifyPreviewToken(tok, payload)) {
      return NextResponse.json({ error: (await getServerTSafe())("errApi.mobile.invalidToken") }, { status: 403 });
    }
  } else {
    const { getMobileSession } = await import("@/lib/mobile-auth");
    const session = await getMobileSession(req);
    if (!session) {
      return NextResponse.json({ error: (await getServerTSafe())("errApi.common.notAuthenticated") }, { status: 401 });
    }
  }

  // Security: no path traversal
  if (filePath.includes("..")) {
    return NextResponse.json({ error: (await getServerTSafe())("errApi.common.forbidden") }, { status: 403 });
  }

  try {
    const paths = await getSitePathsFor(orgId, siteId);
    if (!paths) {
      return NextResponse.json({ error: (await getServerTSafe())("errApi.common.siteNotFound") }, { status: 404 });
    }

    const adapter = new FilesystemMediaAdapter(paths.uploadDir, paths.dataDir);
    const segments = filePath.split("/");
    const data = await adapter.readFile(segments);
    if (!data) return NextResponse.json({ error: (await getServerTSafe())("errApi.common.notFound") }, { status: 404 });

    const ext = segments[segments.length - 1].split(".").pop()?.toLowerCase() ?? "";
    const contentType = MIME[ext] ?? "application/octet-stream";

    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=86400, immutable",
        "X-Content-Type-Options": "nosniff",
        // Security W52 H3 — an uploaded SVG may carry script; a sandbox keeps it off this origin.
        ...(ext === "svg" ? { "Content-Security-Policy": "sandbox" } : {}), // i18n-ignore: Content-Security-Policy header value
      },
    });
  } catch {
    return NextResponse.json({ error: (await getServerTSafe())("errApi.common.notFound") }, { status: 404 });
  }
}
