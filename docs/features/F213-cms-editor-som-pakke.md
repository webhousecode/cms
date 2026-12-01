# F213 — cms' richtext-editor som @broberg-pakke

## Ordre
Ejeren 1/12-2026, relayeret af fdaa (intercom #58683, ordret citat): «Bed også CMS om at lave sin editor som en pakke via Components - så har vi lidt at vælge mellem.» Bestilling: cms-admins richtext-editor (`packages/cms-admin/src/components/editor/rich-text-editor.tsx`, TipTap 3) udgives som @broberg/*-pakke via components, så den kan bruges uden for cms-admin. FDAA-admin er Stack B (Preact). Components får samtidig en tilsvarende bestilling om cardmems editor.

Ordren er relayeret af en peer; planen er derfor lagt i Backlog som forslag. Bygningen starter når ejeren har truffet valget i F213.1.

## Hvad der findes (målt 1/12-2026)
- cms' editor: `rich-text-editor.tsx` 4.651 linjer (hele `components/editor/` 13.030), TipTap 3.32 + tiptap-markdown (`html:true`), gemmer MARKDOWN (D-43f890). Egne noder: callout, audioEmbed, videoEmbed, fileAttachment, interactiveEmbed, mapEmbed, svgEmbed, snippetEmbed, blockMarker, textDragDrop; resizable image; Word-paste-oprydning; AI-boblemenu; korrekturlæsning.
- Hvad den hænger på i cms-admin: 6 interne importer (`@/lib/utils`, `@/lib/paste-sanitizer`, `@/lib/i18n-context`, `@/hooks/use-capabilities`, `@/components/ui/tooltip`, `@/components/media/ai-metadata-popover`), 17 fetch-kald til 9 endpoints (`/api/upload`, `/api/media`, `/api/cms/snippets`, `/api/cms/blocks`, `/api/interactives`, `/api/internal-links`, `/api/media/ai-meta`, `/api/media/ai-analyzed`, `/api/cms/ai/proofread`), 237 oversættelseskald, 15 CSS-tokens.
- **`@broberg/editor` findes allerede** (components F101, v0.1.1): framework-fri kerne på TipTap, markdown ind/ud, egne blokke (`:::navn {attr}:::`), server-rendering uden browser, React- og Preact-adapter. Bygget af cms' 7 drifts-fælder; ~800 linjer; AI og flytning af cardmems editor er udtrykkeligt non-goals dér; consumers.json er tom.

## Scope
Udgiv cms' editor så en anden app kan bruge den, i React og Preact, med cms-admin selv som første forbruger. Alt hvad der i dag er et `fetch` til cms-admin eller et `@/`-import bliver en injiceret udbyder (upload/mediebrowser, link-forslag, snippets/blokke/interactives, AI, oversættelser, rettigheder), så pakken ikke kender cms-admin.

## Non-goals
- Ingen ændring af dataformatet: richtext er fortsat MARKDOWN; eksisterende indhold skal læses og gemmes byte-for-byte.
- Ingen realtids-samarbejde, ingen TipTap Pro/Cloud.
- Cardmems editor (egen bestilling hos components).

## Åbne spørgsmål (F213.1 afgør dem)
1. Samme pakke eller en konkurrerende? Reuse-first (D-ad16af) peger på at cms' funktioner bliver et lag oven på `@broberg/editor`s kerne (egne noder + udbydere), så der ikke opstår to TipTap-kerner. Ejeren har dog bedt om at kunne VÆLGE mellem editorer. Components afgør pakkenavn og -grænse; ejeren afgør om det er to valg eller ét lag.
2. Tolv-nodes-kompatibilitet: cms' embeds (`{{svg:slug|billedtekst}}` m.fl.) og `@broberg/editor`s blokke (`:::navn {attr}:::`) er forskellige markdown-former. Skal én gælde?

## Risiko
- 4.651 linjer med 237 oversættelseskald og 9 API-afhængigheder: løftet skal ske uden at ændre adfærd i cms-admin (2.412 tests + Lens-flows er porten).
- F150 (paste-sanitering) er In progress i samme fil; skal lande først eller flyttes med.
- En editor der tilføjer et tomt afsnit ved load giver falsk ændring (kendt fælde #3230) — round-trip-testen er porten.

## Reuse
Discovery/roster: `@broberg/editor` (components F101) findes og er den naturlige base; fd-sundhed bruger den (F025.10 Done). Intet nævnt i `consumers.json`. Planen genbruger kernen frem for at lave en anden; om den skal være et separat valg er F213.1's spørgsmål.
