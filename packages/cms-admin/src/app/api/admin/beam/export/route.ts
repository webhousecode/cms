/**
 * POST /api/admin/beam/export — Create and download a .beam archive.
 *
 * Returns the .beam file as a binary download.
 * Auth: requires the `beam.transfer` permission (admin only).
 */
import { NextResponse } from "next/server";
import { createReadStream, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createBeamArchive } from "@/lib/beam/export";
import { requirePermission } from "@/lib/permissions";
import { getServerTSafe } from "@/i18n/server";

export async function POST() {
  const t = await getServerTSafe();
  // Security W45 H1 — this used to refuse only `viewer`, so an editor could
  // download the site's data. `beam.transfer` is admin-only.
  const denied = await requirePermission("beam.transfer");
  if (denied) return denied;

  try {
    const { filePath, fileName, manifest } = await createBeamArchive();

    // Read the archive into memory and clean up temp file
    const buf = await readFile(filePath);
    try { rmSync(filePath); } catch { /* ignore */ }

    return new NextResponse(buf, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${fileName}"`,
        "X-Beam-Id": manifest.beamId,
        "X-Beam-Stats": JSON.stringify(manifest.stats),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : t("errAdmin.beam.exportFailed");
    console.error("[beam/export]", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
