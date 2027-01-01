/**
 * Security W53 H3 / D-c353e2 — a reader (a role without `content.edit`) sees what is published,
 * never drafts or the trash. Applied where the CMS instance is handed out, so every route and page
 * that reads content inherits the rule, instead of each one remembering it.
 */
import { ROLE_PERMISSIONS, hasPermission } from "./permissions-shared";

type Doc = { status?: string };
type Content = {
  findById: (...a: any[]) => Promise<any>;
  findBySlug: (...a: any[]) => Promise<any>;
  findMany: (collection: string, options?: any) => Promise<{ documents: Doc[]; total: number }>;
  findByTag: (tag: string, collections?: string[], options?: any) => Promise<{ documents: Doc[]; total: number }>;
  search: (query: string, options?: any) => Promise<any[]>;
};

const published = <T extends Doc | null>(d: T): T | null => (d && d.status === "published" ? d : null);
const onlyPublished = (r: { documents: Doc[]; total: number }) => {
  const documents = r.documents.filter((d) => d.status === "published");
  return { documents, total: r.total - (r.documents.length - documents.length) };
};

export function publishedOnly<C extends { content: any }>(cms: C): C {
  const c = cms.content as Content;
  const view: Content = {
    findById: async (col: string, id: string) => published(await c.findById(col, id)),
    findBySlug: async (col: string, slug: string) => published(await c.findBySlug(col, slug)),
    findMany: async (col, options) => onlyPublished(await c.findMany(col, { ...options, status: "published" })),
    findByTag: async (tag, cols, options) => onlyPublished(await c.findByTag(tag, cols, { ...options, status: "published" })),
    search: (q, options) => c.search(q, { ...options, status: "published" }),
  };
  // Writes are refused for readers by the routes themselves; only the reads are replaced here.
  const content = new Proxy(cms.content as object, {
    get: (target, key, receiver) =>
      key in view ? view[key as keyof Content] : Reflect.get(target, key, receiver),
  });
  return { ...cms, content } as C;
}

export function isReaderRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return !hasPermission(ROLE_PERMISSIONS[role as keyof typeof ROLE_PERMISSIONS] ?? [], "content.edit");
}

/** True when THIS request comes from a reader of the named site (or of the active site). */
export async function requestIsReader(site?: { orgId: string; siteId: string }): Promise<boolean> {
  try {
    const { cookies, headers } = await import("next/headers");
    const { getSessionUser, verifyToken } = await import("./auth");
    const auth = (await headers()).get("authorization");
    const bearer = auth && /^Bearer\s+/i.test(auth) ? await verifyToken(auth.replace(/^Bearer\s+/i, "").trim()) : null;
    const session = bearer ?? (await getSessionUser(await cookies()));
    if (!session) return false;
    const { isSelfDescribingPrincipal, getSiteRole } = await import("./require-role");
    if (isSelfDescribingPrincipal(session.sub)) return false;
    if (!site) return isReaderRole(await getSiteRole());
    const { getTeamMembersForSite } = await import("./team");
    const members = await getTeamMembersForSite(site.orgId, site.siteId);
    return isReaderRole(members.find((m) => m.userId === session.sub)?.role);
  } catch (err) {
    // Outside a request (scheduler, build) there is no reader to hide anything from.
    if (err instanceof Error && /request scope|cookies|headers/i.test(err.message)) return false;
    throw err;
  }
}
