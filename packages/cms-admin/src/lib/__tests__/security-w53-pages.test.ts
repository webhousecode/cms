import { describe, it, expect, vi, beforeEach } from "vitest";
import { SignJWT } from "jose";

/** Security W53 K2 — admin pages were rendered (and their data sent) for users not on the site. */

const h = vi.hoisted(() => ({ userRole: "editor", accessible: null as null | { orgId: string; siteId: string } }));

const registry = {
  defaultOrgId: "o", defaultSiteId: "mine",
  orgs: [{ id: "o", name: "O", sites: [{ id: "mine" }, { id: "theirs" }] }],
};
vi.mock("@/lib/site-registry", () => ({
  loadRegistry: async () => registry,
  findSite: (_r: unknown, o: string, s: string) => (o === "o" && ["mine", "theirs"].includes(s) ? { id: s } : null),
  findOrg: () => registry.orgs[0],
  findSiteOrgId: (_r: unknown, s: string) => (["mine", "theirs"].includes(s) ? "o" : null),
  getDefaultSite: () => ({ org: registry.orgs[0], site: { id: "mine" } }),
}));
vi.mock("@/lib/team", () => ({
  getTeamMembersForSite: async (_o: string, s: string) => (s === "mine" ? [{ userId: "u1" }] : []),
}));
vi.mock("@/lib/team-access", () => ({ findFirstAccessibleSite: async () => h.accessible }));
vi.mock("@/lib/auth", () => ({ getUsers: async () => [{ id: "u1", role: h.userRole }] }));

const page = async (path: string, site: string) => {
  const { NextRequest } = await import("next/server");
  const { resolveJwtSecret } = await import("@/lib/dev-jwt-secret");
  const token = await new SignJWT({ sub: "u1", role: h.userRole })
    .setProtectedHeader({ alg: "HS256" }).setExpirationTime("5m")
    .sign(new TextEncoder().encode(resolveJwtSecret()));
  const { proxy } = await import("@/proxy");
  return proxy(new NextRequest(`http://x${path}`, {
    headers: { cookie: `cms-session=${token}; cms-active-org=o; cms-active-site=${site}` },
  }));
};

beforeEach(() => { h.userRole = "editor"; h.accessible = { orgId: "o", siteId: "mine" }; });

describe("admin page membership", () => {
  it.each([
    ["/admin/content/posts/secret", "theirs"],
    ["/admin/theirs/content/posts/secret", "mine"],
    ["/admin/agents", "theirs"],
  ])("sends a non-member away from %s without rendering it", async (path, site) => {
    const res = await page(path, site);
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/admin");
    expect(res.headers.get("set-cookie")).toContain("cms-active-site=mine");
    expect(res.headers.get("x-middleware-next")).toBeNull();
  });
  it("shows a user with no site the no-access page instead of the requested one", async () => {
    h.accessible = null;
    const res = await page("/admin/content/posts/secret", "theirs");
    expect(res.headers.get("x-middleware-rewrite")).toContain("/admin/no-access");
  });
  it("lets a member through (negative control)", async () => {
    expect((await page("/admin/content/posts/hello", "mine")).headers.get("x-middleware-next")).toBe("1");
  });
  it("lets the instance admin through (negative control)", async () => {
    h.userRole = "admin";
    expect((await page("/admin/content/posts/secret", "theirs")).headers.get("x-middleware-next")).toBe("1");
  });
});
