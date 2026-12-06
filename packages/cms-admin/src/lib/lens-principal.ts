/**
 * Security W49 H3 — Lens' LOOK-ONLY session: `lens` without `lensWrite`.
 * One predicate (its own module, so no test has to mock auth to reach it) shared by getMobileSession
 * and checkMobileSiteAccess. The proxy's cookie-path guard keeps its literal expression: lens-two-keys.test.ts
 * seals that exact text, and this predicate means the same thing.
 */
export function isLookOnlyLens(payload: object | null | undefined): boolean {
  const p = payload as { lens?: unknown; lensWrite?: unknown } | null | undefined;
  return p?.lens === true && p?.lensWrite !== true;
}
