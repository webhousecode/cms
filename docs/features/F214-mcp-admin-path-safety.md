# F214 — MCP admin-ruten: filstier bygget af MCP-argumenter

Fundet 1/12-2026. `listRevisions` i `packages/cms-admin/src/app/api/mcp/admin/route.ts` (ca. linje 361) sammensætter en filsti af `collection` og `slug` fra MCP-kaldets argumenter uden nogen regel. En kalder med `../` i argumentet kan potentielt læse uden for sitets revisionsmappe.

## Konsekvens
En MCP-bruger kan muligvis læse filer uden for det site tokenet gælder for. Projektets sikkerhedskrav (F67): al filsti-input valideres mod path traversal.

## Plan
Mål først om det kan udnyttes (test med `../`), derefter ret med en fælles stivalidator der afviser alt uden for site-roden. Gennemgå de øvrige handlere i samme rute for samme mønster.

## Reuse
Brug eksisterende sti-hjælpere i cms-admin hvis de findes (søg før ny kode).
