import { describe, it, expect, vi, afterEach } from "vitest";

/** Server-side fetches of site-chosen addresses, and scheduler events staying on their own site. */

vi.mock("@/lib/auth", () => ({ getSessionUser: async () => ({ sub: "u1" }) }));
vi.mock("next/headers", () => ({ cookies: async () => ({}), headers: async () => new Headers() }));
vi.mock("@/lib/require-role", () => ({ getSiteRole: async () => "editor" }));
vi.mock("@/lib/site-paths", () => ({ getActiveSiteIds: async () => ({ orgId: "o", siteId: "mine" }) }));
vi.mock("@/i18n/server", () => ({ getServerTSafe: async () => (k: string) => k }));

afterEach(() => vi.unstubAllEnvs());

describe("guardedFetch in production", () => {
  it.each(["http://127.0.0.1:1/x", "http://10.0.0.5/", "http://[::1]/", "file:///etc/passwd"])("refuses %s", async (url) => {
    vi.stubEnv("NODE_ENV", "production");
    const { guardedFetch, assertPublicUrl } = await import("../public-fetch");
    await expect(guardedFetch(url)).rejects.toThrow("Address is not public");
    await expect(assertPublicUrl(url)).rejects.toThrow("Address is not public");
  });
  it("lets a public literal address through the endpoint check (negative control)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { assertPublicUrl } = await import("../public-fetch");
    await expect(assertPublicUrl("https://93.184.215.14/")).resolves.toBeUndefined();
  });
});

describe("scheduler stream", () => {
  it("forwards only the active site's events", async () => {
    const { GET } = await import("@/app/api/admin/scheduler-stream/route");
    const { emitSchedulerEvents } = await import("../scheduler-bus");
    const res = await GET();
    const reader = res.body!.getReader();
    const evt = { id: "1", action: "published" as const, collection: "posts", slug: "s", title: "t", timestamp: "now" };
    emitSchedulerEvents([
      { ...evt, id: "other", orgId: "o", siteId: "theirs" },
      { ...evt, id: "same-site-name", orgId: "x", siteId: "mine" },
      { ...evt, id: "own", orgId: "o", siteId: "mine" },
    ]);
    const first = new TextDecoder().decode((await reader.read()).value);
    expect(first).toContain('"id":"own"');
    await reader.cancel();
  });
});
