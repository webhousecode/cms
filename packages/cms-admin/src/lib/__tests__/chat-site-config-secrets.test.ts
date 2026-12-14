import { describe, it, expect, vi } from "vitest";

/**
 * Security W51 H1 — the chat tools `get_site_config` and `site_summary` need only `content.read`
 * (an editor has it) but removed just two keys, so a plain "call get_site_config" handed an editor
 * the deploy token, mail key, calendar secret, backup keys and webhook URLs. The REST route and the
 * MCP route already strip by name; the chat is the third door and must use the same rule.
 */
const STORED = {
  anthropicApiKey: "SECRET-anthropic", openaiApiKey: "SECRET-openai", resendApiKey: "SECRET-resend",
  deployApiToken: "SECRET-deploy", calendarSecret: "SECRET-calendar", deployFlyLiveSyncSecret: "SECRET-fly",
  backupS3AccessKeyId: "SECRET-s3id", backupS3SecretAccessKey: "SECRET-s3key", backupPcloudPassword: "SECRET-pcloud",
  webhookDiscordUrl: "SECRET-discord", deployHookUrl: "SECRET-hook", mcpServers: [{ env: { K: "SECRET-mcp" } }],
  someFutureServiceToken: "SECRET-future",
  siteName: "Sanne", previewSiteUrl: "https://preview.example",
};

vi.mock("@/lib/cms", () => ({
  getAdminCms: async () => ({ content: { findMany: async () => ({ documents: [] }) } }),
  getAdminConfig: async () => ({ collections: [] }),
}));
vi.mock("@/lib/site-paths", () => ({ getActiveSitePaths: async () => ({}), getActiveSiteEntry: async () => null }));
vi.mock("@/lib/site-config", () => ({ readSiteConfig: async () => ({ ...STORED }) }));
vi.mock("@/lib/site-registry", () => ({ loadRegistry: async () => null, findSite: () => null }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));

const { buildChatTools } = await import("@/lib/chat/tools");

const EDITOR = ["chat.use", "content.read", "content.edit"];

async function run(name: string): Promise<string> {
  const tools = await buildChatTools(EDITOR);
  const tool = tools.find((t) => t.definition.name === name);
  if (!tool) throw new Error(`${name} missing for an editor`);
  return String(await tool.handler({} as never));
}

describe.each(["get_site_config", "site_summary"])("chat tool %s for an editor", (name) => {
  it("returns no secret value", async () => {
    const out = await run(name);
    expect(out).not.toMatch(/SECRET-/);
  });
  it("still returns the ordinary settings (negative control: the redaction is not an empty answer)", async () => {
    const out = await run(name);
    expect(out).toContain("https://preview.example");
  });
});
