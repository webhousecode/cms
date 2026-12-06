/**
 * Security W41 H3 — site-config GET handed non-admins every secret the named
 * list did not know about (inherited AI keys, deploy token, Fly sync secret…).
 */
import { describe, it, expect } from "vitest";
import { stripSecretsForNonAdmin, redactSiteConfigForMcp } from "../site-config-redact";

describe("stripSecretsForNonAdmin", () => {
  it("removes every field whose name says secret, including ones no list mentions", () => {
    const r: Record<string, unknown> = {
      aiAnthropicApiKey: "a", aiOpenaiApiKey: "b", aiGeminiApiKey: "c", deployGitHubToken: "d",
      deployFlyLiveSyncSecret: "e", psiApiKey: "f", someFutureServiceToken: "g", backupPcloudUsername: "h",
      webhookDiscordUrl: "i", deployHookUrl: "j", mcpServers: [{ env: { K: "v" } }],
      previewSiteUrl: "https://x", deployProductionUrl: "https://y", siteName: "S",
    };
    stripSecretsForNonAdmin(r);
    expect(r).toEqual({ previewSiteUrl: "https://x", deployProductionUrl: "https://y", siteName: "S" });
  });
});

/**
 * Security W49 H2 — MCP `get_site_config` (scope `read`) deleted 8 named keys and handed back the
 * rest: deploy live-sync secret, backup S3 keys and pCloud password, PSI/GEO keys, webhook URLs and
 * secrets, mcpServers env. The web route already used the name-based rule; the MCP route must too.
 */
describe("redactSiteConfigForMcp", () => {
  const stored = {
    anthropicApiKey: "a", resendApiKey: "b", deployApiToken: "c", calendarSecret: "d",
    deployFlyLiveSyncSecret: "e", backupS3AccessKeyId: "f", backupS3SecretAccessKey: "g",
    backupPcloudPassword: "h", psiApiKey: "i", geoApiKey: "j", webhookCustomSecret: "k",
    webhookDiscordUrl: "l", schedulerWebhookUrl: "m", deployHookUrl: "n", mcpServers: [{ env: { K: "v" } }],
    someFutureServiceToken: "o",
    siteName: "Sanne", previewSiteUrl: "https://x", locales: ["da", "en"], cacheTtl: 0,
  };

  it("returns only what is not a secret — every key from the report, plus ones nobody listed", () => {
    expect(redactSiteConfigForMcp(stored)).toEqual({ siteName: "Sanne", previewSiteUrl: "https://x", locales: ["da", "en"], cacheTtl: 0 });
  });
  it("does not mutate the stored object", () => {
    const copy = JSON.parse(JSON.stringify(stored));
    redactSiteConfigForMcp(stored);
    expect(stored).toEqual(copy);
  });
  it("copes with an empty or missing config", () => {
    expect(redactSiteConfigForMcp(null)).toEqual({});
    expect(redactSiteConfigForMcp({})).toEqual({});
  });
});
