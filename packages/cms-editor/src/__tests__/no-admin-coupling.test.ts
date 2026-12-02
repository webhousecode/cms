import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

// F213.2 AC2 — the package must not know cms-admin: no `@/` import, no fetch against `/api/`.

/** Returns the offending lines of a source text. */
export function couplingViolations(source: string): string[] {
  const bad: string[] = [];
  source.split("\n").forEach((line, i) => {
    if (/^\s*(\*|\/\*)/.test(line)) return; // JSDoc / block comment lines may mention `/api/` to explain a provider
    const code = line.replace(/\/\/.*$/, ""); // a line comment may too
    if (/(?:from|import)\s*\(?\s*["'`]@\//.test(code)) bad.push(`${i + 1}: @/ import`);
    if (/\bfetch\s*\(\s*(?:["'`]|new URL\(\s*["'`])\/api\//.test(code)) bad.push(`${i + 1}: fetch against /api/`);
    if (/\bfetch\s*\(\s*\n?\s*["'`]\/api\//.test(code)) bad.push(`${i + 1}: fetch against /api/`);
    // an iframe/img/link attribute is a coupling too, not only fetch (the interactive preview was one)
    if (/["'`]\/api\//.test(code)) bad.push(`${i + 1}: /api/ path in code`);
  });
  return bad;
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : sourceFiles(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
}

describe("the package source knows no cms-admin (F213.2)", () => {
  const srcDir = path.resolve(__dirname, "..");

  it("scans at least one source file", () => {
    expect(sourceFiles(srcDir).length).toBeGreaterThan(0);
  });

  it("has no @/ import and no fetch against /api/", () => {
    const found = sourceFiles(srcDir).flatMap((f) =>
      couplingViolations(fs.readFileSync(f, "utf-8")).map((v) => `${path.relative(srcDir, f)}:${v}`),
    );
    expect(found).toEqual([]);
  });

  // Negative control: the detector itself must be able to go red.
  describe("the detector can fail", () => {
    it.each([
      [`import { cn } from "@/lib/utils";`, "@/ import"],
      [`import { t } from '@/lib/i18n-context'`, "@/ import"],
      [`const m = await import("@/lib/x");`, "@/ import"],
      [`const r = await fetch("/api/upload", { method: "POST" });`, "fetch against /api/"],
      ["const r = await fetch(`/api/internal-links?q=${q}`);", "fetch against /api/"],
      [`fetch('/api/media')`, "fetch against /api/"],
      ["<iframe src={`/api/interactives/${id}/preview`} />", "/api/ path in code"],
    ])("flags %s", (line, what) => {
      expect(couplingViolations(line).join(" ")).toContain(what);
    });

    it("does not flag a comment or an external URL", () => {
      expect(couplingViolations(" * `GET /api/media` — the host maps this")).toEqual([]);
      expect(couplingViolations(`// was fetch("/api/upload") and from "@/lib/utils"`)).toEqual([]);
      expect(couplingViolations(`await fetch("https://nominatim.openstreetmap.org/search")`)).toEqual([]);
    });
  });
});
