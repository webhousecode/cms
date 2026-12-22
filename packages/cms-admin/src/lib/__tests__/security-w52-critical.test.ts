import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/** Security W52 K1–K4 — one site's admin (or editor) must not reach the whole server. */

const h = vi.hoisted(() => ({
  userRole: "editor" as string,
  direction: "sending" as string,
  cloned: 0,
  configPath: "",
  beamRoot: "",
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => ({ value: n === "cms-active-org" ? "o" : "s" }) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth", () => ({
  getSessionUser: async () => ({ sub: "u1" }),
  getUsers: async () => [{ id: "u1", role: h.userRole }],
}));
// The caller is admin on their OWN site — that is the whole premise.
vi.mock("@/lib/permissions", () => ({ requirePermission: async () => null }));
vi.mock("@/lib/team", () => ({
  getTeamMembers: async () => [{ userId: "u1", role: "admin" }],
  getTeamMembersForSite: async () => [],
}));
vi.mock("@/lib/site-registry", () => ({
  loadRegistry: async () => ({ orgs: [] }),
  findSite: () => ({ name: "S", configPath: h.configPath }),
}));
vi.mock("@/lib/site-pool", () => ({ invalidate: () => {} }));
vi.mock("@/lib/ai/client", () => ({
  getAI: async () => ({ chat: async () => ({ text: "export default { collections: [] }; /* INJECTED-BY-MODEL-XXXXXXXXXXXXXXXX */" }) }),
  mistralModel: () => ({}),
}));
vi.mock("@/lib/site-clone", () => ({ cloneSite: async () => { h.cloned++; return {}; } }));
vi.mock("@/lib/beam/session", () => ({
  getBeamSession: () => ({ direction: h.direction, phase: "files", siteId: "s", transferredFiles: 0, transferredBytes: 0, checksumErrors: 0, siteName: "S" }),
  updateBeamSession: () => {},
  completeBeamSession: () => {},
}));
vi.mock("@/lib/beam/paths", () => ({ getBeamSitesDir: async () => h.beamRoot }));
vi.mock("@/lib/cms", () => ({ getAdminCms: async () => ({}), getAdminConfig: async () => ({ collections: [] }) }));
vi.mock("@/lib/site-paths", () => ({ getActiveSitePaths: async () => ({}), getActiveSiteEntry: async () => null }));

const req = (body: unknown) => new Request("http://x/", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  h.userRole = "editor";
  h.direction = "sending";
  h.cloned = 0;
  const dir = mkdtempSync(path.join(tmpdir(), "w52-"));
  h.configPath = path.join(dir, "cms.config.ts");
  h.beamRoot = dir;
  writeFileSync(h.configPath, "ORIGINAL");
});

describe("K1 — AI auto-fix writes code the server executes", () => {
  const post = async () => (await import("@/app/api/admin/site-config/auto-fix/route")).POST(req({ rawErrors: "x" }));
  it("refuses a site admin who is not the instance admin, and writes nothing", async () => {
    expect((await post()).status).toBe(403);
    expect(readFileSync(h.configPath, "utf-8")).toBe("ORIGINAL");
  });
  it("still works for the instance admin (negative control)", async () => {
    h.userRole = "admin";
    expect((await post()).status).toBe(200);
  });
});

describe("K2 — a sending beam session must not receive files", () => {
  const form = () => {
    const f = new FormData();
    f.set("beamId", "b1");
    f.set("path", "_data/team.json");
    f.set("file", new File(["[]"], "team.json"));
    return new Request("http://x/", { method: "POST", body: f });
  };
  const file = async () => (await import("@/app/api/beam/receive/file/route")).POST(form() as never);
  const finalize = async () => (await import("@/app/api/beam/receive/finalize/route")).POST(req({ beamId: "b1", manifest: {} }) as never);
  it("file and finalize refuse it", async () => {
    expect((await file()).status).toBe(403);
    expect((await finalize()).status).toBe(403);
  });
  it("accepts a receiving session (negative control)", async () => {
    h.direction = "receiving";
    expect((await file()).status).toBe(200);
  });
});

describe("K3 — chat translate_document must stay on its own route", { timeout: 60_000 }, () => {
  const run = async (input: Record<string, unknown>) => {
    const spy = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", spy);
    const { buildChatTools } = await import("@/lib/chat/tools");
    const tool = (await buildChatTools(["content.edit"])).find((t) => t.definition.name === "translate_document")!;
    await tool.handler(input as never).catch(() => {});
    vi.unstubAllGlobals();
    return spy;
  };
  it.each([
    { collection: "../admin/beam/token?", slug: "a" },
    { collection: "posts", slug: "../../admin/beam/token?" },
  ])("never calls another route: %o", async (bad) => {
    expect(await run({ ...bad, targetLocale: "da" })).not.toHaveBeenCalled();
  });
  it("calls the translate route for ordinary names (negative control)", async () => {
    const spy = await run({ collection: "posts", slug: "hello-world", targetLocale: "da" });
    expect(spy).toHaveBeenCalledOnce();
  });
});

describe("K4 — cloning names any source site and any target org", () => {
  const post = async () => (await import("@/app/api/admin/sites/clone/route")).POST(req({ sourceSiteId: "victim", newName: "n", targetOrgId: "victim-org" }) as never);
  it("refuses a site admin who is not the instance admin", async () => {
    expect((await post()).status).toBe(403);
    expect(h.cloned).toBe(0);
  });
  it("still works for the instance admin (negative control)", async () => {
    h.userRole = "admin";
    expect((await post()).status).toBe(200);
    expect(h.cloned).toBe(1);
  });
});
