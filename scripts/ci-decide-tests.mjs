#!/usr/bin/env node
/**
 * CIrkus F001.7 — does THIS push need its own run of the Tests workflow?
 *
 * Deploy webhouse.app calls the same test.yml as its gate. A push that Deploy runs for would run
 * the whole suite twice (≈ the biggest cost per push). Deploy ignores docs and test-only pushes
 * (its `paths-ignore`), so those would never be tested if Tests stopped running on push.
 *
 *   run the standalone Tests run  <=>  something besides docs changed (tests are relevant)
 *                                      AND everything changed is something Deploy ignores
 *                                      (so Deploy will not run the suite for this commit)
 *
 * Fail-safe: no file list, or any doubt → "true" (run the tests). It only ever answers "false"
 * when Deploy provably runs the same suite on the same commit.
 *
 * The two lists below MUST equal deploy.yml's `paths-ignore` (ci-decide-tests.test.ts enforces it).
 * Usage: git diff --name-only BEFORE SHA | node scripts/ci-decide-tests.mjs  → prints `run=true|false`
 */
import { fileURLToPath } from "node:url";

export const DEPLOY_IGNORE = [
  "docs/**",
  "**/*.md",
  ".claude/**",
  "LICENSE",
  "packages/cms-admin/e2e/**",
  "**/__tests__/**",
  "**/*.test.ts",
  "**/*.spec.ts",
];

/** The subset of DEPLOY_IGNORE that is not test code: changes here need no test run at all. */
export const DOCS_ONLY = ["docs/**", "**/*.md", ".claude/**", "LICENSE"];

/** GitHub path-filter glob → RegExp (`**` any depth incl. none before a slash, `*` within a segment). */
function toRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      if (glob[i + 2] === "/") { re += "(?:.*/)?"; i += 2; } else { re += ".*"; i += 1; }
    } else if (c === "*") re += "[^/]*";
    else re += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export function matches(file, patterns) {
  return patterns.some((p) => toRegExp(p).test(file));
}

/** "true" when this push needs the standalone Tests run, "false" when Deploy covers (or nothing needs) it. */
export function decideStandalone(files) {
  const list = files.map((f) => f.trim()).filter(Boolean);
  if (list.length === 0) return "true"; // cannot tell → run
  const testsRelevant = list.some((f) => !matches(f, DOCS_ONLY));
  const deployRuns = list.some((f) => !matches(f, DEPLOY_IGNORE));
  return testsRelevant && !deployRuns ? "true" : "false";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let input = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => console.log(`run=${decideStandalone(input.split("\n"))}`));
}
