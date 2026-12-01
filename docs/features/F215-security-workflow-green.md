# F215 — Fælles security-workflow er rød

Målt 1/12-2026 på commit 3d8ff232 (kørsel 46741363389). `security` er rød på hver commit, så en reel ny sårbarhed drukner i støj (D-12d58c: CI skal altid være grøn).

## Fire spor
1. **workflows (68)** — unpinned actions, template-injection (`${{ github.* }}` i `run:`), `secrets: inherit`, for brede permissions i `.github/workflows/*`.
2. **deps-vuln (55)** — findes i eksempel-lockfiles og undermapper (next@16.2.1, astro, sharp, devalue, js-yaml, nanoid, zod, hono, drizzle, Capacitor SwiftPM). `packages/cms-admin` kører next 16.4.6 og er ikke ramt af de kritiske Next-fund. Afklar pr. fund om det er eksempel-kode (opdater eller fjern) eller levende.
3. **install (1)** — `examples/static/trail` bruger `workspace:*`, som npm ikke kan installere frosset.
4. **sast (18)** — shell-injection i workflows, manglende `USER` i Dockerfiles (eksempler + builder).

## Konsekvens
En rød port dækker over nye fund. De levende produktionsfund (cms-admin) er lukket i F209 og 3d8ff232; resten er hygiejne i eksempler og workflows, men gaten blokerer ikke deploy i dag.

## Reuse
Fælles workflow-skabelon ejes af components (fly-server-deploy); ret der først hvis rodårsagen ligger i den.
