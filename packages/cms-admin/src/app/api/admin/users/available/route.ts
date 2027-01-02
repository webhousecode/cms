import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSessionUser, getUsers } from "@/lib/auth";
import { getTeamMembers, getTeamMember, getTeamMembersForSite } from "@/lib/team";
import { isInstanceAdmin } from "@/lib/instance-admin";
import { loadRegistry } from "@/lib/site-registry";

/**
 * GET /api/admin/users/available
 * Returns CMS-wide users who are NOT already team members on the active site.
 * Used for autocomplete in the invite form.
 */
export async function GET() {
  const cookieStore = await cookies();
  const session = await getSessionUser(cookieStore);
  if (!session) return NextResponse.json({ users: [] });

  // Only admins can see available users
  const member = await getTeamMember(session.sub);
  if (!member || member.role !== "admin") {
    return NextResponse.json({ users: [] });
  }

  const [allUsers, teamMembers] = await Promise.all([
    getUsers(),
    getTeamMembers(),
  ]);

  const teamUserIds = new Set(teamMembers.map((m) => m.userId));

  // Security W53 M4 — a site admin sees the people of their own organisation, not every customer's.
  let visible: Set<string> | null = null;
  if (!(await isInstanceAdmin())) {
    const registry = await loadRegistry();
    if (registry) {
      const orgId = cookieStore.get("cms-active-org")?.value ?? registry.defaultOrgId;
      visible = new Set();
      for (const site of registry.orgs.find((o) => o.id === orgId)?.sites ?? []) {
        for (const m of await getTeamMembersForSite(orgId, site.id)) visible.add(m.userId);
      }
    }
  }

  // Return users not already on this site's team
  const available = allUsers
    .filter((u) => !teamUserIds.has(u.id) && (!visible || visible.has(u.id)))
    .map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
    }));

  return NextResponse.json({ users: available });
}
