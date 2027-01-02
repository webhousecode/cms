import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import * as OTPAuth from "otpauth";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** One-time codes work once; transfer tokens are not on disk. */

const h = vi.hoisted(() => ({ dir: "", saved: [] as any[] }));
vi.mock("../site-registry", () => ({ getAdminDataDir: () => h.dir }));
vi.mock("../site-paths", () => ({ getActiveSitePaths: async () => ({ dataDir: h.dir }) }));
vi.mock("../auth", () => ({ getUserById: async () => null, saveUser: async (u: unknown) => void h.saved.push(u) }));

beforeEach(() => { h.dir = fs.mkdtempSync(path.join(os.tmpdir(), "cms-reuse-")); h.saved = []; });
afterEach(() => fs.rmSync(h.dir, { recursive: true, force: true }));

describe("authenticator codes", () => {
  it("accepts a code once and refuses the same code again", async () => {
    const { verifyLoginCode } = await import("../totp");
    const secret = new OTPAuth.Secret({ size: 20 });
    const code = new OTPAuth.TOTP({ secret, digits: 6, period: 30 }).generate();
    const user = { id: "u", email: "a@example.com", totp: { secret: secret.base32, createdAt: "", backupCodeHashes: [] } };
    expect(await verifyLoginCode(user as never, code)).toBe(true);
    expect(await verifyLoginCode(h.saved.at(-1), code)).toBe(false);
  });
});

describe("authenticator replacement", () => {
  it("refuses a new enrollment while one is active", async () => {
    const auth = await import("../auth");
    vi.spyOn(auth, "getUserById").mockResolvedValue({ id: "u", email: "a@example.com", totp: { secret: "x" } } as never);
    const { startEnrollment } = await import("../totp");
    await expect(startEnrollment("u")).rejects.toThrow("already on");
    expect(h.saved).toHaveLength(0);
  });
});

describe("beam tokens", () => {
  it("keeps only a fingerprint on disk, owner-only, and still accepts the token once", async () => {
    const { generateBeamToken, validateAndConsumeBeamToken } = await import("../beam/tokens");
    const { token } = await generateBeamToken("x");
    const file = path.join(h.dir, "beam-tokens.json");
    expect(fs.readFileSync(file, "utf-8")).not.toContain(token);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(await validateAndConsumeBeamToken(`${token}x`, h.dir)).toBeNull();
    expect(await validateAndConsumeBeamToken(token, h.dir)).not.toBeNull();
    expect(await validateAndConsumeBeamToken(token, h.dir)).toBeNull();
  });
});
