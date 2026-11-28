/**
 * Security W45 H1 — a beam export handed an EDITOR the site's secrets.
 *
 *  - POST /api/admin/beam/export only refused `viewer`, though the permission
 *    `beam.transfer` exists (admin-only). An editor got a zip.
 *  - The zip carried: backup S3/pCloud credentials and PSI/geo keys in
 *    site-config.json (the redaction list was short), MCP keys in clear
 *    (the list named `mcp-keys.json`, the real file is `mcp-config.json`, and its
 *    keys sit in `keys: [{key}]` which the array branch of stripSecrets never
 *    reached), the GitHub service token, the page-build webhook secret and the
 *    pending invitation tokens (copied raw, no list at all).
 *
 * Secret FILES are left out of the archive rather than redacted: a placeholder
 * like "[REDACTED]" written back into mcp-config.json by the importer would be a
 * valid, guessable MCP key.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { ROLE_PERMISSIONS, hasPermission } from "../permissions-shared";
import { EXCLUDED_DATA_FILES, redactDataFile } from "../beam/redact";
import { BEAM_REDACTED } from "../beam/types";

// Distinct sentinels: if ANY of them survives into the archive text, it leaks.
const S = {
  s3Id: "SENTINEL-S3-ACCESS-KEY-ID",
  s3Secret: "SENTINEL-S3-SECRET",
  pcloudUser: "SENTINEL-PCLOUD-USER",
  pcloudPass: "SENTINEL-PCLOUD-PASS",
  psi: "SENTINEL-PSI-KEY",
  geo: "SENTINEL-GEO-KEY",
  calendar: "SENTINEL-CALENDAR-SECRET",
  discord: "SENTINEL-DISCORD-URL",
  hookSecret: "SENTINEL-WEBHOOK-ARRAY-SECRET",
  mcpEnv: "SENTINEL-MCP-SERVER-ENV",
  deploy: "SENTINEL-DEPLOY-TOKEN",
  mistral: "SENTINEL-MISTRAL-KEY",
  future: "SENTINEL-A-KEY-ADDED-NEXT-MONTH",
};

const SITE_CONFIG = {
  siteName: "Acme",
  defaultLocale: "da",
  autoPublish: true,
  backupS3AccessKeyId: S.s3Id,
  backupS3SecretAccessKey: S.s3Secret,
  backupPcloudUsername: S.pcloudUser,
  backupPcloudPassword: S.pcloudPass,
  psiApiKey: S.psi,
  geoOpenaiApiKey: S.geo,
  calendarSecret: S.calendar,
  webhookDiscordUrl: S.discord,
  schedulerWebhooks: [{ url: "https://x.test/h", secret: S.hookSecret }],
  mcpServers: [{ name: "x", env: { TOKEN: S.mcpEnv } }],
  deployApiToken: S.deploy,
  // not on any list: only the NAME says it is a secret (W41 H3 lesson)
  someNewServiceApiKey: S.future,
};

describe("redactDataFile — site-config.json", () => {
  const out = redactDataFile("site-config.json", JSON.stringify(SITE_CONFIG));

  it("is included", () => {
    expect(out.include).toBe(true);
  });

  it("no secret value survives anywhere in the output text", () => {
    if (!out.include) throw new Error("excluded");
    for (const [k, v] of Object.entries(S)) expect(out.content, k).not.toContain(v);
  });

  it("non-secret settings pass through unchanged", () => {
    if (!out.include) throw new Error("excluded");
    const o = JSON.parse(out.content);
    expect(o.siteName).toBe("Acme");
    expect(o.defaultLocale).toBe("da");
    expect(o.autoPublish).toBe(true);
  });

  it("reports what the receiver must configure, by field name", () => {
    if (!out.include) throw new Error("excluded");
    expect(out.secrets).toEqual(expect.arrayContaining(["BACKUPS3SECRETACCESSKEY", "PSIAPIKEY", "SOMENEWSERVICEAPIKEY"]));
  });

  it("string secrets become the redaction marker; list/object secrets are removed", () => {
    if (!out.include) throw new Error("excluded");
    const o = JSON.parse(out.content);
    expect(o.psiApiKey).toBe(BEAM_REDACTED);
    expect(o.schedulerWebhooks).toBeUndefined();
    expect(o.mcpServers).toBeUndefined();
  });
});

describe("redactDataFile — ai-config.json (existing behaviour kept)", () => {
  it("still redacts the named provider keys", () => {
    const out = redactDataFile("ai-config.json", JSON.stringify({ mistralApiKey: S.mistral, defaultModel: "m" }));
    if (!out.include) throw new Error("excluded");
    expect(out.content).not.toContain(S.mistral);
    expect(JSON.parse(out.content).defaultModel).toBe("m");
  });
});

describe("secret FILES are left out of the archive", () => {
  it.each([
    "mcp-config.json",
    "mcp-keys.json",
    "github-service-token.json",
    "page-build-webhook-secret.json",
    "invitations.json",
    "beam-tokens.json",
    // Found by exercising the export against production after the first fix: the
    // archive still carried the instance's user list (password hashes, TOTP
    // secrets, passkeys), its API-token list, push device tokens and the MCP
    // server config (spawn commands + env). None of that belongs in a site archive.
    "users.json",
    "access-tokens.json",
    "device_tokens.json",
    "mcp-servers.json",
  ])("%s is excluded", (name) => {
    expect(EXCLUDED_DATA_FILES.has(name)).toBe(true);
    expect(redactDataFile(name, JSON.stringify({ keys: [{ key: "SENTINEL-MCP-KEY" }] })).include).toBe(false);
  });

  it("a backup copy of an excluded file is excluded too (users.json.bak was in the archive)", () => {
    for (const name of ["users.json.bak", "mcp-config.json.bak", "anything.json.bak", "notes.bak"]) {
      expect(redactDataFile(name, "{}").include, name).toBe(false);
    }
  });

  it("a secret-bearing file that does not parse is excluded, never copied raw", () => {
    expect(redactDataFile("site-config.json", `{ "psiApiKey": "${S.psi}", oops`).include).toBe(false);
  });

  it("CONTROL: an ordinary data file is included untouched", () => {
    const body = JSON.stringify({ hello: "world" });
    const out = redactDataFile("some-feature-state.json", body);
    expect(out).toEqual({ include: true, content: body, secrets: [] });
  });

  it("CONTROL: a non-JSON file that is not a secret file is included as-is", () => {
    const out = redactDataFile("notes.txt", "plain text");
    expect(out).toEqual({ include: true, content: "plain text", secrets: [] });
  });
});

describe("beam.transfer is an admin permission", () => {
  it("editors do not hold it; admins do", () => {
    expect(hasPermission(ROLE_PERMISSIONS.editor, "beam.transfer")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.viewer, "beam.transfer")).toBe(false);
    expect(hasPermission(ROLE_PERMISSIONS.admin, "beam.transfer")).toBe(true);
  });
});

// ── the route ──
let DENIED: Response | null = null;
const createBeamArchive = vi.fn(async () => ({
  filePath: "/nonexistent",
  fileName: "x.beam",
  manifest: { beamId: "b", stats: {} },
}));
const requirePermission = vi.fn(async (_p: string) => DENIED);

vi.mock("@/lib/permissions", () => ({ requirePermission: (p: string) => requirePermission(p) }));
vi.mock("@/lib/beam/export", () => ({ createBeamArchive: () => createBeamArchive() }));

describe("POST /api/admin/beam/export is gated on beam.transfer", () => {
  beforeEach(() => {
    DENIED = null;
    requirePermission.mockClear();
    createBeamArchive.mockClear();
  });

  it("asks for beam.transfer, and when refused builds no archive", async () => {
    DENIED = new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
    const { POST } = await import("@/app/api/admin/beam/export/route");
    const res = await POST();
    expect(requirePermission).toHaveBeenCalledWith("beam.transfer");
    expect(res.status).toBe(403);
    expect(createBeamArchive).not.toHaveBeenCalled();
  });

  it("CONTROL: when allowed it does build the archive", async () => {
    const { POST } = await import("@/app/api/admin/beam/export/route");
    await POST().catch(() => undefined); // the stub path does not exist; only the call matters
    expect(createBeamArchive).toHaveBeenCalledTimes(1);
  });
});

// Both transports must go through the shared rule. Nothing else would notice if
// one of them stopped calling it (push is never exercised against production),
// so pin the source — the same technique as deploy-stale-guard.test.ts.
describe("export and push both use the shared redaction", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "../beam");
  for (const file of ["export.ts", "push.ts"]) {
    const src = readFileSync(join(dir, file), "utf8");

    it(`${file} calls redactDataFile and drops what it refuses`, () => {
      expect(src).toMatch(/import \{ redactDataFile \} from "\.\/redact"/);
      expect(src).toMatch(/redactDataFile\(entry,/);
      expect(src).toMatch(/if \(!redacted\.include\) continue;/);
    });

    it(`${file} has no private copy of the old strip loop`, () => {
      expect(src).not.toMatch(/function stripSecrets\(/);
      expect(src).not.toMatch(/SECRET_FIELDS\[entry\]/);
    });
  }
});
