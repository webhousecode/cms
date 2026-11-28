/**
 * POST /api/admin/import/upload — Upload a file, parse it, return detected fields.
 *
 * Accepts multipart/form-data with "file" field.
 * Returns: { format, fields, rowCount, preview (first 5 rows) }
 */
import { NextRequest, NextResponse } from "next/server";
import { parseFile, parseMarkdownFiles, detectFormat, type ImportFormat } from "@/lib/import-engine";
import { requirePermission } from "@/lib/permissions";
import { getServerTSafe } from "@/i18n/server";

export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const denied = await requirePermission("import.execute"); if (denied) return denied;

  try {
    const formData = await request.formData();
    const files = formData.getAll("file") as File[];

    if (files.length === 0) {
      return NextResponse.json({ error: t("errAdmin.import.noFile") }, { status: 400 });
    }

    const firstFile = files[0];
    const format = detectFormat(firstFile.name);
    let records: Record<string, unknown>[];
    let fields: string[];

    if (format === "markdown" && files.length > 1) {
      // Multiple markdown files
      const mdFiles = await Promise.all(
        files.map(async (f) => ({ name: f.name, content: await f.text() })),
      );
      const parsed = parseMarkdownFiles(mdFiles, t);
      records = parsed.records;
      fields = parsed.fields;
    } else {
      const content = await firstFile.text();
      const parsed = parseFile(content, format, firstFile.name, t);
      records = parsed.records;
      fields = parsed.fields;
    }

    return NextResponse.json({
      format,
      fields,
      rowCount: records.length,
      preview: records.slice(0, 5),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : t("errAdmin.import.parseFailed");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
