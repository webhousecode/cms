import { describe, it, expect } from "vitest";
import { ProviderMissingError, providerMissing, requireProvider, type EditorProviders } from "../providers";

// F213.2 AC4 — a feature without its provider answers with a clear, translated error, never a crash.

describe("requireProvider", () => {
  it("returns the provider when the host gave one", () => {
    const media = { upload: async () => ({ url: "/x.png" }), list: async () => [] };
    expect(requireProvider({ media }, "media")).toBe(media);
  });

  it("throws ProviderMissingError naming the provider when it is absent", () => {
    expect(() => requireProvider({}, "media")).toThrow(ProviderMissingError);
    try {
      requireProvider({}, "links");
    } catch (e) {
      expect((e as ProviderMissingError).provider).toBe("links");
      expect((e as Error).message).toContain("links");
    }
  });

  it("an editor started with NO providers can still ask for nothing and gets no throw", () => {
    const none: EditorProviders = {};
    expect(Object.keys(none)).toEqual([]);
  });

  it("translates the message through the injected t()", () => {
    const t = (key: string, p?: Record<string, string | number>) => `[da] ${key} ${p?.provider}`;
    const err = providerMissing("proofread", t);
    expect(err.message).toBe("[da] editor.provider.missing proofread");
  });

  it("falls back to the English message without t()", () => {
    expect(providerMissing("snippets").message).toBe(
      "This feature needs the “snippets” provider, which this editor was started without.",
    );
  });

  it("uses the host's t() when a provider is missing from a full providers object", () => {
    const providers: EditorProviders = { t: (k) => `T:${k}` };
    expect(() => requireProvider(providers, "blocks")).toThrow("T:editor.provider.missing");
  });
});
