import { NextRequest, NextResponse } from "next/server";
import { getSessionWithSiteRole } from "@/lib/require-role";
import {
  listConversations,
  searchConversations,
  saveConversation,
  type StoredConversation,
} from "@/lib/chat/conversation-store";
import { isSafeFileId } from "@/lib/safe-file-id";
import { getServerTSafe } from "@/i18n/server";

export async function GET(request: NextRequest) {
  const t = await getServerTSafe();
  const session = await getSessionWithSiteRole();
  if (!session) return NextResponse.json({ error: t("errCms.shared.noAccess") }, { status: 403 });

  const q = request.nextUrl.searchParams.get("q")?.trim();
  const conversations = q
    ? await searchConversations(session.userId, q)
    : await listConversations(session.userId);
  return NextResponse.json({ conversations });
}

export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const session = await getSessionWithSiteRole();
  if (!session) return NextResponse.json({ error: t("errCms.shared.noAccess") }, { status: 403 });

  const body = (await request.json()) as Partial<StoredConversation>;

  // Security W48 H1 — the id becomes a file name.
  if (body.id !== undefined && !isSafeFileId(body.id)) {
    return NextResponse.json({ error: t("errApi.common.invalidBody") }, { status: 400 });
  }

  const conv: StoredConversation = {
    id: body.id ?? crypto.randomUUID(),
    userId: session.userId,
    title: body.title ?? t("errCms.chat.newConversation"),
    messages: body.messages ?? [],
    createdAt: body.createdAt ?? new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  await saveConversation(conv);
  return NextResponse.json({ conversation: conv });
}
