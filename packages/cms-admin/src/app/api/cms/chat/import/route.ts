import { requirePermission } from "@/lib/permissions";
import { NextRequest, NextResponse } from "next/server";
import { getSessionWithSiteRole } from "@/lib/require-role";
import { importExportZip, previewImport } from "@/lib/chat/chat-export";
import { getServerTSafe } from "@/i18n/server";

/** POST /api/cms/chat/import — import or preview a chat export ZIP */
export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const session = await getSessionWithSiteRole();
  if (!session) return NextResponse.json({ error: t("errCms.shared.noAccess") }, { status: 403 });
  // Security W52 H8 — memories and chats are chat use, not mere membership (same bar as /chat/memory).
  const denied = await requirePermission("chat.use");
  if (denied) return denied;

  const isPreview = request.nextUrl.searchParams.get("preview") === "true";
  const contentType = request.headers.get("content-type") ?? "";

  let zipBuffer: Buffer;
  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const file = formData.get("file") as File | null;
    if (!file) {
      return NextResponse.json({ error: t("errCms.chatImport.noFile") }, { status: 400 });
    }
    zipBuffer = Buffer.from(await file.arrayBuffer());
  } else {
    const arrayBuf = await request.arrayBuffer();
    zipBuffer = Buffer.from(arrayBuf);
  }

  if (zipBuffer.length === 0) {
    return NextResponse.json({ error: t("errCms.chatImport.emptyFile") }, { status: 400 });
  }

  try {
    if (isPreview) {
      const preview = await previewImport(zipBuffer, session.userId);
      return NextResponse.json(preview);
    }

    const result = await importExportZip(zipBuffer, session.userId);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: t("errCms.chatImport.importFailed", { error: err instanceof Error ? err.message : t("errCms.chatImport.invalidZip") }) },
      { status: 400 }
    );
  }
}
