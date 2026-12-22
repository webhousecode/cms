import { describe, it, expect, vi, beforeEach } from "vitest";
import http from "node:http";

/** Security W52 H1–H10. */

const h = vi.hoisted(() => ({
  userRole: "editor" as string,
  denied: [] as string[],
  asked: [] as string[],
  viaToken: false,
  written: [] as string[],
  bought: 0,
  orgWrites: 0,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => ({ value: n === "cms-active-org" ? "o" : "s" }) }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/auth", () => ({
  COOKIE_NAME: "cms-session",
  getSessionUser: async () => ({ sub: "u1" }),
  getUsers: async () => [{ id: "u1", role: h.userRole, email: "a@b" }],
  verifyToken: async () => ({ sub: "u1", email: "a@b", viaToken: h.viaToken }),
  updateUser: async () => ({ name: "n", email: "a@b" }),
  createToken: async () => "signed",
  createUser: async () => ({}),
  verifyPassword: async () => true,
}));
vi.mock("@/lib/permissions", () => ({
  requirePermission: async (p: string) => {
    h.asked.push(p);
    return h.denied.includes(p) ? new Response(null, { status: 403 }) : null;
  },
}));
vi.mock("@/lib/site-paths", () => ({ getActiveSitePaths: async () => ({ dataDir: "/tmp/w52-h1" }), getSitePathsFor: async () => ({ uploadDir: "/u", dataDir: "/d" }), getActiveSiteEntry: async () => null }));
vi.mock("fs/promises", async (orig) => {
  const real = await orig<typeof import("fs/promises")>();
  const writeFile = async (p: string) => { h.written.push(String(p)); };
  return { ...real, default: { ...real, mkdir: async () => {}, writeFile }, mkdir: async () => {}, writeFile };
});
vi.mock("@/lib/bid", () => ({ isBidConfigured: () => false, legacyLoginAllowed: () => true }));
vi.mock("@/lib/preview-token", () => ({ verifyPreviewToken: () => true, signPreviewToken: () => "t" }));
vi.mock("@/lib/media/filesystem", () => ({ FilesystemMediaAdapter: class { async readFile() { return Buffer.from("<svg onload=alert(1)>"); } } }));
vi.mock("@/lib/org-settings", () => ({ getActiveOrgId: async () => "o", readOrgSettings: async () => ({}), writeOrgSettings: async () => { h.orgWrites++; return {}; } }));
vi.mock("@/lib/deploy/dns-client", () => ({
  isDnsApiConfigured: () => true,
  initiateRegistration: async () => ({}),
  confirmRegistration: async () => { h.bought++; return {}; },
  checkDomains: async () => ({}),
  searchDomains: async () => [],
}));
vi.mock("@/lib/require-role", () => ({
  getSessionWithSiteRole: async () => ({ userId: "u1", siteRole: "viewer" }),
  getSiteRole: async () => "admin",
  isSelfDescribingPrincipal: () => false,
}));
vi.mock("@/lib/chat/chat-export", () => ({ buildExportZip: async () => Buffer.from("z"), importExportZip: async () => ({}), previewImport: async () => ({}) }));
vi.mock("@/lib/site-config", () => ({ readSiteConfig: async () => ({}) }));
vi.mock("@/lib/site-registry", () => ({ loadRegistry: async () => null, findSite: () => null }));
vi.mock("@/lib/cms", () => ({ getAdminCms: async () => ({}), getAdminConfig: async () => ({ collections: [] }) }));

const post = (url: string, body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  h.userRole = "editor"; h.denied = []; h.asked = []; h.viaToken = false; h.written = []; h.bought = 0; h.orgWrites = 0;
  vi.unstubAllGlobals();
});

describe("H1 — GitHub connect stores a token only for someone who may manage tokens", () => {
  const callback = async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ access_token: "gh" })));
    process.env.GITHUB_OAUTH_CLIENT_ID = "id";
    process.env.GITHUB_OAUTH_CLIENT_SECRET = "secret";
    const { NextRequest } = await import("next/server");
    const req = new NextRequest("http://x/api/auth/github/callback?code=c&state=s", { headers: { cookie: "github-oauth-state=s" } });
    return (await import("@/app/api/auth/github/callback/route")).GET(req);
  };
  it("writes nothing for a caller without tokens.manage", async () => {
    h.denied = ["tokens.manage"];
    expect((await callback()).status).toBe(403);
    expect(h.written).toEqual([]);
  });
  it("stores it for a permitted user (negative control)", async () => {
    await callback();
    expect(h.written.some((p) => p.endsWith("github-service-token.json"))).toBe(true);
  });
});

describe("H2 — an access token cannot be turned into its owner's session", () => {
  const call = async () => {
    const { NextRequest } = await import("next/server");
    const req = new NextRequest("http://x/api/admin/profile", { method: "POST", body: "{}", headers: { cookie: "cms-session=t" } });
    return (await import("@/app/api/admin/profile/route")).POST(req);
  };
  it("refuses a token session and sets no cookie", async () => {
    h.viaToken = true;
    const res = await call();
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
  it("still serves a normal session (negative control)", async () => {
    expect((await call()).status).toBe(200);
  });
});

describe("H3 — an uploaded SVG is sandboxed on the mobile route too", () => {
  const get = async (file: string) => {
    const { NextRequest } = await import("next/server");
    return (await import("@/app/api/mobile/uploads/route")).GET(new NextRequest(`http://x/api/mobile/uploads?orgId=o&siteId=s&path=${file}&tok=t`));
  };
  it("sends a sandbox policy for svg, none for png", async () => {
    expect((await get("a.svg")).headers.get("content-security-policy")).toBe("sandbox");
    expect((await get("a.png")).headers.get("content-security-policy")).toBeNull();
  });
});

describe("H4 — curation preview never lets content write its own markup", () => {
  const render = async (md: string) => {
    const { renderMarkdown } = await import("@/lib/curation-markdown");
    const { Window } = await import("happy-dom");
    const doc = new Window().document;
    doc.body.innerHTML = renderMarkdown(md);
    return doc as unknown as Document;
  };
  const eventAttrs = (doc: Document) => [...doc.querySelectorAll("*")].flatMap((e) => [...e.attributes].map((a) => a.name)).filter((n) => n.startsWith("on"));
  it.each([
    "[x](![a](https://e/onmouseover=alert(1)//))",
    "[x](https://e/`onmouseover=alert(1)`)",
    "![a](https://e/**onerror=alert(1)**)",
    '[![a](https://e/i.png)](https://e/" onmouseover="alert(1))',
  ])("no event handler from %s", async (md) => {
    expect(eventAttrs(await render(md))).toEqual([]);
  });
  it("refuses a javascript: link", async () => {
    expect((await render("[x](javascript:alert(1))")).querySelector("a")!.getAttribute("href")).toBe("#");
  });
  it("keeps ordinary markdown (negative control)", async () => {
    const doc = await render("**b** [l](https://e/a) ![i](/u/a.png) `c`");
    expect(doc.querySelector("a")!.getAttribute("href")).toBe("https://e/a");
    expect(doc.querySelector("img")!.getAttribute("src")).toBe("/u/a.png");
    expect(doc.querySelector("strong")!.textContent).toBe("b");
    expect(doc.querySelector("code")!.textContent).toBe("c");
  });
});

describe("H6 — the server fetches only public addresses", () => {
  it("classifies addresses", async () => {
    const { isPublicAddress } = await import("@/lib/public-fetch");
    for (const a of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fdaa::3", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
    for (const a of ["1.1.1.1", "172.32.0.1", "2606:4700::1111"]) expect(isPublicAddress(a), a).toBe(true);
  });
  it("never reaches a local server, by address or by name", async () => {
    const { publicFetch } = await import("@/lib/public-fetch");
    let hits = 0;
    const server = http.createServer((_q, r) => { hits++; r.end("secret"); });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const port = (server.address() as { port: number }).port;
    for (const url of [`http://127.0.0.1:${port}/`, `http://localhost:${port}/`, `http://[::ffff:127.0.0.1]:${port}/`]) {
      await expect(publicFetch(url)).rejects.toThrow();
    }
    server.close();
    expect(hits).toBe(0);
  });
});

describe("H7 — translate_site names the active site", () => {
  it("sends the site headers", async () => {
    const calls: Record<string, string>[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: { headers: Record<string, string> }) => { calls.push(init.headers); return new Response(""); });
    const { buildAllToolPairs } = await import("@/lib/chat/tools");
    const tool = (await buildAllToolPairs()).find((t) => t.definition.name === "translate_site")!;
    await tool.handler({ targetLocale: "da" } as never);
    expect(calls[0]!["x-cms-active-org"]).toBe("o");
    expect(calls[0]!["x-cms-active-site"]).toBe("s");
  }, 60_000);
});

describe("H8 — chat export/import is chat use", () => {
  it("asks for chat.use and refuses without it", async () => {
    h.denied = ["chat.use"];
    const exp = await (await import("@/app/api/cms/chat/export/route")).GET();
    const { NextRequest } = await import("next/server");
    const imp = await (await import("@/app/api/cms/chat/import/route")).POST(new NextRequest("http://x/", { method: "POST", body: "z" }));
    expect([exp.status, imp.status]).toEqual([403, 403]);
  });
});

describe("H9/H10 — org keys and domain purchases are for the instance admin", () => {
  const org = () => import("@/app/api/admin/org-settings/route");
  const buy = async () => (await import("@/app/api/admin/dns/registrar/route")).POST(post("http://x/", { action: "confirm", domain_name: "a.dk", confirm_token: "t" }) as never);
  it("refuses a site admin", async () => {
    const { NextRequest } = await import("next/server");
    expect((await (await org()).GET()).status).toBe(403);
    expect((await (await org()).POST(new NextRequest("http://x/", { method: "POST", body: "{}" }))).status).toBe(403);
    expect((await buy()).status).toBe(403);
    expect([h.orgWrites, h.bought]).toEqual([0, 0]);
  });
  it("lets the instance admin through (negative control)", async () => {
    h.userRole = "admin";
    expect((await (await org()).GET()).status).toBe(200);
    expect((await buy()).status).toBe(200);
    expect(h.bought).toBe(1);
  });
});
