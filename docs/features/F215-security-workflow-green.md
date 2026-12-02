# F215 — Fælles security-workflow er rød

Målt 1/12-2026 på commit 3d8ff232 (kørsel 46741363389). `security` er rød på hver commit, så en reel ny sårbarhed drukner i støj (D-12d58c: CI skal altid være grøn).

## Fire spor
1. **workflows (68)** — unpinned actions, template-injection (`${{ github.* }}` i `run:`), `secrets: inherit`, for brede permissions i `.github/workflows/*`. ÅBEN.
2. **deps-vuln (55)** — LUKKET i F215.1, se afgørelser nedenfor.
3. **install (1)** — LUKKET i F215.1: `examples/static/trail/package-lock.json` slettet (mappen er pnpm-workspace-medlem og bruger rodens `pnpm-lock.yaml`).
4. **sast (18)** — 6 eksempel-Dockerfiles er lukket via `exclude examples` (F215.1). ÅBEN: 10 workflow-fund (shell-injection, `secrets: inherit`) og 2 Dockerfiles (`packages/cms-admin/builder`, `.../fly-live-assets`).

## F215.1 — afgørelser for de 55 deps-fund (1/12-2026)
| Gruppe | Afgørelse |
|---|---|
| tar, cross-spawn, websocket-driver, happy-dom/ws, zod under shadcn (rod-lockfilen, `packages/*`) | RETTET via `overrides` og happy-dom 21 (3d8ff232, cfd78431). `pnpm audit`: 0 kritiske. |
| zod 3.25.76 via `@broberg/lens-engine` | RETTET 2/12-2026: lens-engine 0.15.0 (zod 4) tvunget via override (58bdea21); ack fjernet; `security / deps` grøn uden den (kørsel 46775050411). |
| Capacitor SwiftPM 8.3.0 (`packages/cms-mobile`) | ACK til 2027-05-01. Kræver `cap sync` og iOS-build på en Mac; appen er ikke udgivet. |
| Alt i `examples/**` (next, astro, sharp, sveltekit, drizzle, hono, nanoid, django/go/ruby-lockfiles uden parser) | `exclude examples` i `.github/security-gate.json`. `npm audit fix` er kørt på de fire npm-lockfiles (55 → 16 fund inden undtagelsen). Resten følger den udgivne `@webhouse/cms` (0.4.27 trækker stadig drizzle ^0.38; kilden i `packages/cms` er ^0.45.4 og rettes ved næste udgivelse). |

Gate-quirk målt: `skipImporters` dækker kun pnpm-importers (ikke npm-lockfiles i en mappe), og en ack med `path` rammer aldrig et deps-fund (fundet bærer `lock`, ikke `path`). Derfor `exclude` og acks uden path.

## Konsekvens
Jobbene install, deps og sbom er grønne (kørsel 46752618062 på 696496da). `security` som helhed er stadig rød på workflows (68) og sast (12) — næste story.

## Reuse
Fælles workflow-skabelon ejes af components (fly-server-deploy) og security-gate; security.yml skrives af cardmem. Ret der først hvis rodårsagen ligger i skabelonen.
