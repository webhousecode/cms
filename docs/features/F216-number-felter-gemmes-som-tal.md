# F216 — Number-felter gemmes som tekst

Meldt af sanneandersen 2/12-2026 (intercom #59337), målt via `GET /api/cms/treatments?site=sanneandersen`: `priceDkk: "900"`, `durationMin: "60"`, `order: "10"` gemmes som tekst, når Sanne opretter eller redigerer et dokument i admin. Ældre dokumenter har rigtige tal. Konsekvens hos dem: betaling afviste behandlingerne som «ingen pris» (de har gjort deres læsning robust, F158.1). Samme fejlklasse som F053 (subscriptions.priceDkkPerMonth "89").

## Rodårsag (målt)
1. `packages/cms-admin/src/components/editor/field-editor.tsx`: switchen har ingen `case "number"`; typen falder til `default`, et tekst-input der gemmer en streng.
2. Skrivevejen (`POST /api/cms/[collection]`, `PUT /api/cms/[collection]/[slug]`) kiggede aldrig på den erklærede felttype, så API-, MCP- og chat-skrivere kunne også gemme tekst.

## Løsning
Admin får et rigtigt number-felt (gemmer tal, tømt felt fjerner nøglen), og begge skrive-ruter gør en ren numerisk streng i et number-felt til et tal før tjek og lagring (`lib/number-fields.ts`). Kun TYPEN ændres, aldrig beløbet: alt der ikke er et rent decimaltal inden for sikkert heltalsområde lades uændret.

## Eksisterende dokumenter
Ikke rørt. De indeholder priser; D-bdbb73 kræver Christians direkte ordre før beløb ændres. Ret kun typen, aldrig værdien, og kun efter hans ja. Se F216.2.

## Reuse
Samme mønster som `select-options.ts`/`document-schema.ts` (én ejer af skema-spørgsmålet). Ingen ny cross-cutting kapabilitet.
