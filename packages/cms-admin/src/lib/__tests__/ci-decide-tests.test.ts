/**
 * CIrkus F001.7 — one test run per commit. `scripts/ci-decide-tests.mjs` decides whether a push
 * needs the standalone Tests run, or whether Deploy webhouse.app already runs the same suite.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
// @ts-expect-error plain .mjs script outside the package, no types
import { decideStandalone, matches, DEPLOY_IGNORE, DOCS_ONLY } from "../../../../../scripts/ci-decide-tests.mjs";

const ROOT = path.resolve(__dirname, "../../../../..");

describe("decideStandalone", () => {
  it("a code push is tested by Deploy's gate → no standalone run", () => {
    expect(decideStandalone(["packages/cms-admin/src/lib/x.ts"])).toBe("false");
    expect(decideStandalone(["packages/cms-admin/src/lib/x.ts", "packages/cms-admin/src/lib/__tests__/x.test.ts"])).toBe("false");
  });

  it("a test-only push is NOT covered by Deploy (it ignores it) → the standalone run is what tests it", () => {
    expect(decideStandalone(["packages/cms-admin/src/lib/__tests__/x.test.ts"])).toBe("true");
    expect(decideStandalone(["packages/cms-editor/src/__tests__/a.test.tsx", "packages/cms-admin/e2e/flow.spec.ts"])).toBe("true");
    expect(decideStandalone(["packages/cms/src/foo.spec.ts"])).toBe("true");
  });

  it("a docs-only push needs no test run at all", () => {
    expect(decideStandalone(["docs/features/F1.md"])).toBe("false");
    expect(decideStandalone(["README.md", ".claude/fleet.md", "LICENSE"])).toBe("false");
  });

  it("a docs + test push runs the standalone suite (tests changed, Deploy ignores everything)", () => {
    expect(decideStandalone(["docs/x.md", "packages/cms-admin/src/lib/__tests__/x.test.ts"])).toBe("true");
  });

  it("fails safe: no file list means run the tests", () => {
    expect(decideStandalone([])).toBe("true");
    expect(decideStandalone(["", "  "])).toBe("true");
  });

  it("a root-level file Deploy does not ignore (package.json, a workflow) counts as code", () => {
    expect(decideStandalone(["package.json"])).toBe("false");
    expect(decideStandalone([".github/workflows/test.yml"])).toBe("false");
  });
});

describe("glob matching mirrors GitHub's path filters", () => {
  it("`**/*.md` matches at the root and at any depth; `docs/**` only under docs", () => {
    expect(matches("README.md", ["**/*.md"])).toBe(true);
    expect(matches("a/b/c.md", ["**/*.md"])).toBe(true);
    expect(matches("docs/a/b.txt", ["docs/**"])).toBe(true);
    expect(matches("src/docs/a.txt", ["docs/**"])).toBe(false);
    expect(matches("a.mdx", ["**/*.md"])).toBe(false);
  });
});

describe("one source: the script's list equals deploy.yml's paths-ignore", () => {
  it("DEPLOY_IGNORE is exactly deploy.yml's push paths-ignore (a drift would silently skip or double tests)", () => {
    const yml = fs.readFileSync(path.join(ROOT, ".github/workflows/deploy.yml"), "utf-8");
    const block = yml.split("paths-ignore:")[1]!.split(/\n\s*\n|\n  workflow_dispatch/)[0]!;
    const fromYml = [...block.matchAll(/^\s*-\s*"([^"]+)"/gm)].map((m) => m[1]);
    expect([...DEPLOY_IGNORE].sort()).toEqual([...fromYml].sort());
    // and DOCS_ONLY is a subset of it
    for (const p of DOCS_ONLY) expect(DEPLOY_IGNORE).toContain(p);
  });
});
