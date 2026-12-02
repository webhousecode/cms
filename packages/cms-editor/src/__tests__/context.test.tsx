import { describe, it, expect, vi } from "vitest";
import { createElement, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { EditorProvider, useCapability, useEditorProviders, useNotify, useT } from "../context";
import { defaultT, interpolate } from "../i18n/translate";
import { EN } from "../i18n/en";

// F213.2 — the editor's context: injected `t`, capabilities, notifier; English default catalog.

type Providers = Parameters<typeof EditorProvider>[0]["providers"];

function render(el: ReactElement, providers?: Providers) {
  return renderToString(providers ? createElement(EditorProvider, { providers, children: el }) : el);
}

describe("default catalog", () => {
  it("translates a real editor key and interpolates {params}", () => {
    expect(defaultT("editor.provider.missing", { provider: "media" })).toBe(
      "This feature needs the “media” provider, which this editor was started without.",
    );
  });
  it("falls back to the key itself when it is unknown", () => {
    expect(defaultT("editor.richText.nope")).toBe("editor.richText.nope");
  });
  it("leaves an unknown {placeholder} as written", () => {
    expect(interpolate("a {x} b {y}", { x: 1 })).toBe("a 1 b {y}");
  });
  it("covers the richText and aiBubbleMenu areas of cms-admin's catalog", () => {
    const keys = Object.keys(EN);
    expect(keys.some((k) => k.startsWith("editor.richText."))).toBe(true);
    expect(keys.some((k) => k.startsWith("editor.aiBubbleMenu."))).toBe(true);
    expect(keys.length).toBeGreaterThan(150);
  });
});

describe("useT", () => {
  const Probe = () => createElement("span", null, useT()("editor.provider.missing", { provider: "links" }));

  it("without a provider uses the English catalog", () => {
    expect(render(createElement(Probe))).toContain("“links”");
  });
  it("uses the host's t when given", () => {
    const html = render(createElement(Probe), { t: (k, p) => `DA:${k}:${p?.provider}` });
    expect(html).toContain("DA:editor.provider.missing:links");
  });
});

describe("useCapability", () => {
  const Probe = ({ name }: { name: string }) => createElement("span", null, String(useCapability(name)));

  it("is ON for everything when the host gave no capabilities (the old default)", () => {
    expect(render(createElement(Probe, { name: "ai" }))).toContain("true");
  });
  it("is ON only for what the set lists", () => {
    const providers = { capabilities: new Set(["ai"]) };
    expect(render(createElement(Probe, { name: "ai" }), providers)).toContain("true");
    expect(render(createElement(Probe, { name: "maps" }), providers)).toContain("false");
  });
  it("an EMPTY set turns everything off (not the same as undefined)", () => {
    expect(render(createElement(Probe, { name: "ai" }), { capabilities: new Set() })).toContain("false");
  });
});

describe("useNotify", () => {
  it("default notifier never throws; errors reach the console, successes are dropped", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    let n!: ReturnType<typeof useNotify>;
    render(createElement(() => { n = useNotify(); return null; }));
    n.success("ok");
    n.error("boom");
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0]?.[0])).toContain("boom");
    spy.mockRestore();
  });
  it("uses the host's notifier", () => {
    const calls: string[] = [];
    const notify = { success: (m: string) => calls.push(`s:${m}`), error: (m: string) => calls.push(`e:${m}`) };
    let n!: ReturnType<typeof useNotify>;
    render(createElement(() => { n = useNotify(); return null; }), { notify });
    n.success("a");
    n.error("b");
    expect(calls).toEqual(["s:a", "e:b"]);
  });
});

describe("useEditorProviders", () => {
  it("returns the object the host passed", () => {
    const providers = { capabilities: new Set(["x"]) };
    let got: unknown;
    render(createElement(() => { got = useEditorProviders(); return null; }), providers);
    expect(got).toBe(providers);
  });
});
