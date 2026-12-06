/**
 * Security W49 H3 — Lens' look-only session (`lens:true`, no `lensWrite`) could write and deploy
 * through /api/mobile/*: that prefix is public in the proxy (so Lens' write guard, which only runs
 * on the cookie path, never saw it), `sub:"lens"` counts as self-describing (role admin from the
 * token on ANY site), and getMobileSession never looked at the claim.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const TOKENS: Record<string, Record<string, unknown>> = {
  look: { sub: "lens", role: "admin", lens: true },
  write: { sub: "lens", role: "admin", lens: true, lensWrite: true },
  sanne: { sub: "sanne", role: "editor" },
};
vi.mock("../auth", () => ({ verifyToken: async (t: string) => TOKENS[t] ?? null }));
vi.mock("../team", () => ({ getTeamMembersForSite: async () => [{ userId: "sanne", role: "editor" }] }));
vi.mock("../site-registry", () => ({
  loadRegistry: async () => ({ orgs: [{ id: "webhouse", sites: [{ id: "sanneandersen" }] }] }),
  findSite: () => ({ id: "sanneandersen" }),
}));

const req = (token: string) => ({ headers: new Headers({ authorization: `Bearer ${token}` }) }) as unknown as NextRequest;

describe("getMobileSession", () => {
  let getMobileSession: typeof import("../mobile-auth").getMobileSession;
  beforeEach(async () => { ({ getMobileSession } = await import("../mobile-auth")); });

  it("refuses Lens' look-only session", async () => {
    expect(await getMobileSession(req("look"))).toBeNull();
  });
  it("still accepts a normal user and the explicit Lens WRITE principal", async () => {
    expect((await getMobileSession(req("sanne")))?.sub).toBe("sanne");
    expect((await getMobileSession(req("write")))?.sub).toBe("lens");
  });
});

describe("checkMobileSiteAccess", () => {
  let check: typeof import("../mobile-site-access").checkMobileSiteAccess;
  beforeEach(async () => { ({ checkMobileSiteAccess: check } = await import("../mobile-site-access")); });

  it("a look-only Lens session is refused on a mobile route that names a site", async () => {
    for (const method of ["GET", "POST", "PATCH", "DELETE"]) {
      expect((await check({ method, orgId: "webhouse", siteId: "sanneandersen", bearer: "look" }))?.status, method).toBe(403);
    }
  });
  it("…and on a mobile route that names NO site (the early return must not let it through)", async () => {
    expect((await check({ method: "POST", orgId: null, siteId: null, bearer: "look" }))?.status).toBe(403);
  });
  it("the Lens WRITE principal and a normal member are unaffected", async () => {
    expect(await check({ method: "PATCH", orgId: "webhouse", siteId: "sanneandersen", bearer: "write" })).toBeNull();
    expect(await check({ method: "PATCH", orgId: "webhouse", siteId: "sanneandersen", bearer: "sanne" })).toBeNull();
  });
  it("no bearer is still left to the route (401)", async () => {
    expect(await check({ method: "GET", orgId: "webhouse", siteId: "sanneandersen", bearer: null })).toBeNull();
  });
});
