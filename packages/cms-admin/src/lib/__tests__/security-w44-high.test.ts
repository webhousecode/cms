/**
 * Security W44 NY-HØJ-C + NY-HØJ-D.
 *
 * D — a `wh_` access token reaches the app as a short-lived admin JWT whose
 *     `sub` is the token's OWNER. requireInstanceAdmin() read that sub, found an
 *     instance admin in users.json and let the token through to the routes that
 *     act on the whole server (registry, MCP servers = process spawn, beam,
 *     wp-migrate) — despite the comment "Bearer tokens never qualify". A leaked
 *     READ token was therefore remote code execution.
 *
 * C — the 30-day inline-edit token lives in localStorage on the customer's site.
 *     Used as a cookie it reached /api/mobile/pair and /quick-pair, which mint a
 *     full 7-day login for the cookie's user.
 *
 * The token JWT now carries `viaToken: true`; the instance-wide checks refuse it,
 * and both pairing routes refuse an editSession. What must NOT change is pinned by
 * the controls: the owner's own session, the internal service/dev principal, and
 * the token OWNER's own reach (token-owner.ts calls isInstanceAdminUser on the
 * owner, which carries no such claim).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

let SESSION: Record<string, unknown> | null = null;

vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth", async (orig) => {
  const m = await orig<typeof import("@/lib/auth")>();
  return { ...m, getSessionUser: async () => SESSION };
});

import { isInstanceAdminUser, isInstanceAdminOperator, isTokenSession } from "../instance-admin";
import { tokenOwnerMayAct } from "../token-owner";
import { POST as pairPost } from "@/app/api/mobile/pair/route";
import { GET as quickPairGet } from "@/app/api/mobile/quick-pair/route";
import { _resetQrSessions } from "../qr-sessions";

const USERS = [
  { id: "owner", role: "admin" as const },
  { id: "customer", role: "editor" as const },
];

describe("W44 D — a token session is never the instance admin for instance-wide operations", () => {
  it("a token owned by the instance admin is refused", () => {
    expect(isInstanceAdminOperator({ sub: "owner", role: "admin", viaToken: true }, USERS)).toBe(false);
  });

  it("a token owned by the internal service principal is refused too", () => {
    expect(isInstanceAdminOperator({ sub: "service-token", role: "admin", viaToken: true }, USERS)).toBe(false);
  });

  it("CONTROL: the owner's own session still is the instance admin", () => {
    expect(isInstanceAdminOperator({ sub: "owner", role: "admin" }, USERS)).toBe(true);
  });

  it("CONTROL: the internal service/dev cookie principals (the owner's own tooling) still are", () => {
    expect(isInstanceAdminOperator({ sub: "service-token", role: "admin" }, USERS)).toBe(true);
    expect(isInstanceAdminOperator({ sub: "dev-token", role: "admin" }, USERS)).toBe(true);
  });

  it("CONTROL: a customer is still not, and no session is not", () => {
    expect(isInstanceAdminOperator({ sub: "customer", role: "admin" }, USERS)).toBe(false);
    expect(isInstanceAdminOperator(null, USERS)).toBe(false);
  });

  it("isTokenSession reads only an explicit true", () => {
    expect(isTokenSession({ sub: "x", viaToken: true })).toBe(true);
    for (const v of [undefined, false, "true", 1, null]) {
      expect(isTokenSession({ sub: "x", viaToken: v as never })).toBe(false);
    }
    expect(isTokenSession(null)).toBe(false);
  });

  it("CONTROL: the token OWNER's own reach is untouched — the pure check the owner-binding uses ignores the claim-less owner session", () => {
    // token-owner.ts asks about the OWNER (no viaToken claim), not about the token session.
    expect(isInstanceAdminUser({ sub: "owner" }, USERS)).toBe(true);
    expect(tokenOwnerMayAct("owner", USERS, null)).toBe(true);
    expect(tokenOwnerMayAct("customer", USERS, [{ userId: "customer" }])).toBe(true);
    expect(tokenOwnerMayAct("customer", USERS, null)).toBe(false);
  });
});

function pairReq(): Request {
  return new Request("https://webhouse.app/api/mobile/pair", { method: "POST", headers: { host: "webhouse.app" } });
}

describe("W44 C — an inline-edit session cannot mint a full mobile login", () => {
  beforeEach(() => {
    _resetQrSessions();
    SESSION = null;
  });

  it("POST /api/mobile/pair refuses an editSession and creates no pairing session", async () => {
    SESSION = { sub: "owner", id: "owner", email: "o@x", name: "O", role: "admin", editSession: true, site: "s" };
    const res = await pairPost(pairReq());
    expect(res.status).toBe(403);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.sessionId).toBeUndefined();
    expect(body.deepLink).toBeUndefined();
  });

  it("GET /api/mobile/quick-pair refuses an editSession and does not redirect to a deep link", async () => {
    SESSION = { sub: "owner", id: "owner", email: "o@x", name: "O", role: "admin", editSession: true, site: "s" };
    const res = await quickPairGet(new (await import("next/server")).NextRequest("https://webhouse.app/api/mobile/quick-pair"));
    expect(res.status).toBe(403);
    expect(res.headers.get("location")).toBeNull();
  });

  it("CONTROL: an ordinary session still gets a pairing session from POST /api/mobile/pair", async () => {
    SESSION = { sub: "owner", id: "owner", email: "o@x", name: "O", role: "admin" };
    const res = await pairPost(pairReq());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { sessionId?: string; deepLink?: string };
    expect(typeof body.sessionId).toBe("string");
    expect(body.deepLink).toMatch(/^webhouseapp:\/\/login\?/);
  });

  it("CONTROL: an ordinary session still gets redirected by GET /api/mobile/quick-pair", async () => {
    SESSION = { sub: "owner", id: "owner", email: "o@x", name: "O", role: "admin" };
    const res = await quickPairGet(new (await import("next/server")).NextRequest("https://webhouse.app/api/mobile/quick-pair"));
    expect([302, 307]).toContain(res.status);
    expect(res.headers.get("location")).toContain("/api/mobile/open");
  });
});

// The claim is worthless unless proxy.ts actually puts it on the JWT. proxy.ts
// has no unit seam, so — like deploy-stale-guard.test.ts does for deploy.yml —
// pin the source: drop the line and the hole reopens while every other test in
// this file stays green.
describe("W44 D — proxy.ts marks the JWT it mints for an access token", () => {
  const proxySrc = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../proxy.ts"), "utf8");
  const at = proxySrc.indexOf("scopes: tokenEntry.scopes");

  it("finds the access-token JWT mint", () => {
    expect(at, "proxy.ts no longer mints a JWT with scopes: tokenEntry.scopes").toBeGreaterThan(-1);
  });

  it("that mint carries viaToken: true, inside the same SignJWT payload", () => {
    const start = proxySrc.lastIndexOf("new SignJWT({", at);
    const end = proxySrc.indexOf("})", at);
    expect(start).toBeGreaterThan(-1);
    expect(proxySrc.slice(start, end)).toMatch(/viaToken:\s*true/);
  });

  it("the service/dev principals' JWTs (the owner's own tooling) do NOT carry it", () => {
    // Every other SignJWT payload in proxy.ts must stay claim-free: marking those
    // would lock the owner's own service token out of the registry.
    const marks = proxySrc.match(/viaToken:\s*true/g) ?? [];
    expect(marks).toHaveLength(1);
  });
});
