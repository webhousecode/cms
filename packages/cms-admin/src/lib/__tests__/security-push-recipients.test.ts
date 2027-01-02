import { describe, it, expect, vi } from "vitest";

/** A deploy or agent notification reaches that site's people, not every customer. */

const h = vi.hoisted(() => ({ registry: true }));
vi.mock("../site-registry", () => ({ loadRegistry: async () => (h.registry ? { orgs: [] } : null) }));
vi.mock("../auth", () => ({
  getUsers: async () => [
    { id: "boss", role: "admin" }, { id: "mine", role: "editor" }, { id: "theirs", role: "editor" },
  ],
}));
vi.mock("../instance-admin", () => ({ isInstanceAdminUser: (u: { role?: string }) => u.role === "admin" }));
vi.mock("../team", () => ({
  getTeamMembersForSite: async (_o: string, s: string) => [{ userId: s === "a" ? "mine" : "theirs" }],
}));

const all = ["boss", "mine", "theirs"];

describe("push recipients", () => {
  it("members of the site plus instance admins", async () => {
    const { recipientsFor } = await import("../push-send");
    expect(await recipientsFor({ orgId: "o", siteId: "a" }, all)).toEqual(["boss", "mine"]);
  });
  it("only instance admins when the site is unknown", async () => {
    const { recipientsFor } = await import("../push-send");
    expect(await recipientsFor({ orgId: null, siteId: null }, all)).toEqual(["boss"]);
  });
  it("everyone on a single-site install (negative control)", async () => {
    h.registry = false;
    const { recipientsFor } = await import("../push-send");
    expect(await recipientsFor({}, all)).toEqual(all);
  });
});
