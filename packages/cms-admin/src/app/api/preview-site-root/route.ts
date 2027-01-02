import { NextRequest, NextResponse } from "next/server";
import { getActiveSitePaths } from "@/lib/site-paths";
import { readFile } from "fs/promises";
import path from "path";
import { getServerTSafe } from "@/i18n/server";

/**
 * Serve dist/index.html for the root path of the preview site.
 */
export async function GET(_req: NextRequest) {
  const sitePaths = await getActiveSitePaths();
  const filePath = path.join(sitePaths.projectDir, "dist", "index.html");

  try {
    const data = await readFile(filePath);
    return new NextResponse(data, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-cache",
        // Security W53 L8 — site HTML must not run as the admin origin.
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox allow-scripts allow-forms allow-popups", // i18n-ignore: HTTP header value
      },
    });
  } catch {
    return NextResponse.json(
      { error: (await getServerTSafe())("errApi.preview.noDistIndex") },
      { status: 404 },
    );
  }
}
