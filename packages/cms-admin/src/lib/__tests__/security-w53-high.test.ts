import { describe, it, expect, vi, beforeEach } from "vitest";

/** Security W53 H1–H5. */

const h = vi.hoisted(() => ({ role: "viewer" as string, fetched: [] as string[] }));
const docs = [
  { id: "1", slug: "live", status: "published" },
  { id: "2", slug: "draft", status: "draft" },
  { id: "3", slug: "gone", status: "trashed" },
];
const content = {
  findById: async (_c: string, id: string) => docs.find((d) => d.id === id) ?? null,
  findBySlug: async (_c: string, slug: string) => docs.find((d) => d.slug === slug) ?? null,
  findMany: async () => ({ documents: docs, total: docs.length }),
  findByTag: async () => ({ documents: docs, total: docs.length }),
  search: async (_q: string, o?: { status?: string }) => docs.filter((d) => !o?.status || d.status === o.status),
  create: async () => "written",
};

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "x" }) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth", () => ({ getSessionUser: async () => ({ sub: "u1" }), verifyToken: async () => null }));
vi.mock("@/lib/require-role", () => ({ getSiteRole: async () => h.role, isSelfDescribingPrincipal: () => false }));
vi.mock("@/lib/team", () => ({ getTeamMembersForSite: async () => [{ userId: "u1", role: h.role }] }));
vi.mock("@/lib/site-config", () => ({ readSiteConfig: async () => ({}) }));

beforeEach(() => { h.role = "viewer"; });

describe("H3 — a reader sees published content only", () => {
  const view = async () => {
    const { publishedOnly, requestIsReader } = await import("@/lib/reader-view");
    const cms = { content, storage: {} };
    return (await requestIsReader()) ? publishedOnly(cms) : cms;
  };
  it("hides drafts and trash on every read, for the active and for a named site", async () => {
    const c = (await view()).content as typeof content;
    expect((await c.findMany()).documents.map((d) => d.slug)).toEqual(["live"]);
    expect((await c.findByTag()).documents.map((d) => d.slug)).toEqual(["live"]);
    expect((await c.search("x")).map((d) => d.slug)).toEqual(["live"]);
    expect(await c.findBySlug("c", "draft")).toBeNull();
    expect(await c.findById("c", "3")).toBeNull();
    expect(await c.findBySlug("c", "live")).not.toBeNull();
    const { requestIsReader } = await import("@/lib/reader-view");
    expect(await requestIsReader({ orgId: "o", siteId: "s" })).toBe(true);
  });
  it("leaves an editor's view alone (negative control)", async () => {
    h.role = "editor";
    expect(((await view()).content as typeof content).findMany).toBe(content.findMany);
  });
});

describe("H4 — only content:write may edit documents over MCP", () => {
  const scopes = async (perms: string[]) => {
    const { permissionsToMcpScopes } = await import("@/lib/mcp-config");
    return permissionsToMcpScopes(perms);
  };
  it.each([["media:write"], ["forms:write"], ["deploy:trigger"], ["tokens:manage"], ["media:delete"]])("%s grants no write", async (p) => {
    const s = await scopes([p]);
    expect(s).not.toContain("write");
    expect(s).not.toContain("ai");
  });
  it("content:write still does (negative control)", async () => {
    expect(await scopes(["content:write"])).toEqual(expect.arrayContaining(["write", "ai"]));
  });
});

describe("H5 — server-wide credential files stay out of a site backup", () => {
  it("names them, copies included, and nothing else", async () => {
    const { isInstanceCredentialFile } = await import("@/lib/beam/redact");
    for (const f of ["users.json", "users.json.bak", "access-tokens.json", "device_tokens.json", "mcp-servers.json"]) {
      expect(isInstanceCredentialFile(f), f).toBe(true);
    }
    for (const f of ["site-config.json", "team.json", "ai-config.json"]) expect(isInstanceCredentialFile(f), f).toBe(false);
  });
});
