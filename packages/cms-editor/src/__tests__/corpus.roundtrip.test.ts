// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { roundTripFull } from "./helpers";

// F213.2 AC1 — every richtext value in examples/** goes through the editor's real extension list.
//
// What is measured (2 Dec 2026, 164 values): 120 come back byte for byte; 44 are hand-/AI-written
// markdown that the editor normalises on its first save (a blank line before a list, raw <p>…</p>
// turned into a paragraph, "*" bullets turned into "-"). Those 44 must be STABLE (a second pass changes
// nothing) and must lose no words. Values the editor itself wrote are canonical and byte-identical.

const EXAMPLES = path.resolve(__dirname, "../../../../examples");
/** Ratchet: this may only go DOWN. A rise means a new rule started rewriting stored content. */
const MAX_NORMALISED_ON_FIRST_SAVE = 44;

function walk(dir: string, accept: (p: string) => boolean, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", ".next", "dist"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, accept, out);
    else if (accept(p)) out.push(p);
  }
  return out;
}

function corpus(): Array<{ id: string; value: string }> {
  const out: Array<{ id: string; value: string }> = [];
  for (const cfg of walk(EXAMPLES, (p) => p.endsWith(`${path.sep}cms.config.ts`))) {
    const dir = path.dirname(cfg);
    const names = [...new Set([...fs.readFileSync(cfg, "utf-8").matchAll(/name:\s*["'](\w+)["']\s*,\s*type:\s*["']richtext["']/g)].map((m) => m[1] as string))];
    if (!names.length) continue;
    for (const f of walk(dir, (p) => p.endsWith(".json") && p.includes(`${path.sep}content${path.sep}`))) {
      let doc: { data?: Record<string, unknown> };
      try { doc = JSON.parse(fs.readFileSync(f, "utf-8")); } catch { continue; }
      for (const n of names) {
        const v = doc.data?.[n];
        if (typeof v === "string" && v.trim()) out.push({ id: `${path.relative(EXAMPLES, f)}:${n}`, value: v });
      }
    }
  }
  return out;
}

/**
 * The set of distinct words: HTML tags, markdown punctuation and whitespace removed. A word that
 * disappears or changes shows; a repeated word that is merged (e.g. "[http://x](http://x)" becoming
 * the autolink "<http://x>") does not — that is normalisation, not loss.
 */
const words = (s: string) =>
  [...new Set(s.replace(/<\/?[a-zA-Z][\w-]*(?:\s[^>]*)?>/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase().split(" "))].sort().join(" ");

describe("examples/** richtext values through the real editor", () => {
  const values = corpus();
  const results = values.map(({ id, value }) => {
    const once = roundTripFull(value);
    return { id, value, once, identical: once.trimEnd() === value.trimEnd() };
  });

  it("finds the corpus (not an empty pass)", () => {
    expect(values.length).toBeGreaterThan(100);
  });

  it("every value is stable: a second load + save changes nothing", () => {
    const unstable = results.filter((r) => roundTripFull(r.once).trimEnd() !== r.once.trimEnd()).map((r) => r.id);
    expect(unstable).toEqual([]);
  });

  it("no value loses or changes a word (distinct words)", () => {
    const lost = results.filter((r) => words(r.once) !== words(r.value)).map((r) => r.id);
    expect(lost).toEqual([]);
  });

  it("the share rewritten on first save never grows (ratchet)", () => {
    const changed = results.filter((r) => !r.identical).length;
    expect(changed).toBeLessThanOrEqual(MAX_NORMALISED_ON_FIRST_SAVE);
  });

  it("negative control: the words check can fail", () => {
    expect(words("Hello **world**")).not.toBe(words("Hello"));
    expect(words("[http://x.dk](http://x.dk)")).toBe(words("<http://x.dk>")); // normalisation is allowed
  });
});

describe("a canonical document with every construct is byte-identical", () => {
  const DOC = [
    "# Heading one",
    "",
    "## Heading two",
    "",
    "Plain paragraph with **bold**, *italic*, `code`, ~~strike~~ and a [link](https://example.com).",
    "",
    "- first",
    "- second",
    "",
    "1. one",
    "2. two",
    "",
    "> a quote",
    "",
    "> [!WARNING]",
    "> **Careful** here.",
    "",
    "![A harbour](/uploads/harbour.jpg \"float:left|width:300px\")",
    "",
    "[video:https://www.youtube.com/watch?v=abc123|start:30]",
    "",
    "!!INTERACTIVE[abc123|My chart|align:left]",
    "",
    "!!MAP[Aalborg, Denmark|14]",
    "",
    "!!FILE[/uploads/files/report.pdf|report.pdf|1.2 MB]",
    "",
    "{{snippet:footer-note}}",
    "",
    "{{svg:logo-mark|The mark}}",
    "",
    "[block:hero-cta]",
    "",
    "---",
    "",
    "The end.",
  ].join("\n");

  it("round-trips byte for byte", () => {
    expect(roundTripFull(DOC).trimEnd()).toBe(DOC);
  });
});
