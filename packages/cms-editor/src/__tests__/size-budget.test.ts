import { describe, it, expect } from "vitest";
import { build } from "esbuild";
import { gzipSync } from "zlib";
import fs from "fs";
import path from "path";

// F213.2 AC5 — the size of the big editor, measured the way components measured the light one:
// esbuild, minified, react/preact external. The number is a CI budget (size-budget.json): growth
// over 5 % fails unless the budget is changed in the same commit. A test fails if the budget is removed.

const ROOT = path.resolve(__dirname, "../..");
const BUDGET_FILE = path.join(ROOT, "size-budget.json");
async function measure(): Promise<{ min: number; gzip: number }> {
  const r = await build({
    entryPoints: [path.join(ROOT, "src/index.ts")],
    bundle: true, minify: true, write: false, format: "esm", platform: "browser", target: "es2022",
    jsx: "automatic", logLevel: "silent",
    external: ["react", "react-dom", "react/jsx-runtime", "react-dom/client", "preact", "preact/*", "leaflet/dist/leaflet.css"],
    loader: { ".css": "empty" },
  });
  const out = r.outputFiles[0]!.contents;
  return { min: out.byteLength, gzip: gzipSync(out).byteLength };
}

describe("bundle size budget", () => {
  it("the budget file exists and is a positive number", () => {
    expect(fs.existsSync(BUDGET_FILE)).toBe(true);
    const b = JSON.parse(fs.readFileSync(BUDGET_FILE, "utf-8")) as { gzipBytes: number };
    expect(b.gzipBytes).toBeGreaterThan(0);
  });

  it("the big editor stays within 5 % of the budget", async () => {
    const budget = (JSON.parse(fs.readFileSync(BUDGET_FILE, "utf-8")) as { gzipBytes: number }).gzipBytes;
    const m = await measure();
    expect(m.gzip, `measured ${m.gzip} B gzip (${m.min} B min); budget ${budget} B`).toBeLessThanOrEqual(Math.round(budget * 1.05));
  }, 120_000);

  it("negative control: the 5 % rule can fail", () => {
    const budget = 1000;
    expect(1051 <= Math.round(budget * 1.05)).toBe(false);
    expect(1050 <= Math.round(budget * 1.05)).toBe(true);
  });
});
