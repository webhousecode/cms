import { NextRequest, NextResponse } from "next/server";
import { cookies, headers } from "next/headers";
import { getSessionUser, getUsers } from "@/lib/auth";
import { getTeamMember } from "@/lib/team";
import { createInvitation, listInvitations } from "@/lib/invitations";
import { sendEmail, renderInviteEmail } from "@/lib/email";
import { readSiteConfig } from "@/lib/site-config";
import { requirePermission } from "@/lib/permissions";
import type { UserRole } from "@/lib/auth";
import { getServerTSafe } from "@/i18n/server";

async function requireSiteAdmin() {
  const cookieStore = await cookies();
  const session = await getSessionUser(cookieStore);
  if (!session) return null;
  // Check team membership on current site
  const member = await getTeamMember(session.sub);
  if (!member || member.role !== "admin") return null;
  return session;
}

export async function GET() {
  const t = await getServerTSafe();
  const session = await requireSiteAdmin();
  if (!session) {
    return NextResponse.json({ error: t("errAdmin.common.siteAdminRequired") }, { status: 403 });
  }
  const invitations = await listInvitations();
  return NextResponse.json({ invitations });
}

export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const denied = await requirePermission("users.manage"); if (denied) return denied;
  const session = await requireSiteAdmin();
  if (!session) {
    return NextResponse.json({ error: t("errAdmin.common.siteAdminRequired") }, { status: 403 });
  }

  const body = (await request.json()) as { email?: string; role?: UserRole };
  if (!body.email) {
    return NextResponse.json({ error: t("errAdmin.invitations.emailRequired") }, { status: 400 });
  }

  const role = body.role ?? "editor";
  if (!["admin", "editor", "viewer"].includes(role)) {
    return NextResponse.json({ error: t("errAdmin.common.invalidRole") }, { status: 400 });
  }

  // Check if user already has access to this site
  const users = await getUsers();
  const existingUser = users.find((u) => u.email.toLowerCase() === body.email!.toLowerCase());
  if (existingUser) {
    const existingMember = await getTeamMember(existingUser.id);
    if (existingMember) {
      return NextResponse.json({ error: t("errAdmin.invitations.alreadyMember") }, { status: 409 });
    }
  }

  try {
    const invitation = await createInvitation(body.email, role, session.sub);

    // Build invite URL from request origin
    const headerStore = await headers();
    const host = headerStore.get("host") ?? "localhost:3010";
    const protocol = host.startsWith("localhost") ? "http" : "https";
    // The configured address wins: the Host header is the caller's to write.
    const base = process.env.NEXTAUTH_URL?.replace(/\/$/, "") || `${protocol}://${host}`; // i18n-ignore: URL
    const inviteUrl = `${base}/admin/invite/${invitation.token}`; // i18n-ignore: URL

    // Try to send email — non-blocking, invite still works via copy-link
    let emailSent = false;
    let emailError: string | undefined;
    try {
      const siteConfig = await readSiteConfig();
      const siteName = siteConfig.emailFromName || "webhouse.app";
      const { subject, html } = await renderInviteEmail({
        inviterName: session.name,
        siteName,
        role,
        inviteUrl,
        expiresInDays: 7,
      });
      const result = await sendEmail({ to: body.email, subject, html });
      emailSent = result.ok;
      if (!result.ok) emailError = result.error;
    } catch (err) {
      // The invitation is still created and the copy-link still works, so this
      // must not fail the request — but it must not be silent either. An empty
      // catch left the admin with "not sent" and no reason at all, which is the
      // same dead end as the old "sent" that had not been.
      emailSent = false;
      emailError = err instanceof Error ? err.message : t("errAdmin.invitations.mailFailed");
    }

    return NextResponse.json({ invitation, emailSent, emailError });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : t("errAdmin.invitations.createFailed");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
