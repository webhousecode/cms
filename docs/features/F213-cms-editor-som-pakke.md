# F213 — cms' richtext-editor som @broberg-pakke

## Ordre
Ejeren 1/12-2026, relayeret af fdaa (intercom #58683, ordret citat): «Bed også CMS om at lave sin editor som en pakke via Components - så har vi lidt at vælge mellem.» Bestilling: cms-admins richtext-editor (`packages/cms-admin/src/components/editor/rich-text-editor.tsx`, TipTap 3) udgives som @broberg/*-pakke via components, så den kan bruges uden for cms-admin. FDAA-admin er Stack B (Preact). Components får samtidig en tilsvarende bestilling om cardmems editor.

Ordren kom relayeret af en peer. **Ejeren har selv valgt 1/12-2026 (se nedenfor):** to editorer, ikke ét lag.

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

## Ejerens valg 1/12-2026
Ejerens ord (chatten i cms-sessionen): «Jeg tror gerne vil have en stor fra CMS og en lightweight til admin redigering med mulighed for add-ons eller plugins, og lightweight må gerne have mulighed [for] stavekontrol feature». Det afgør F213.1's hovedspørgsmål:

| | Stor | Let |
|---|---|---|
| Hvad | cms' fulde richtext-editor (denne epic, F213.2-F213.5) | `@broberg/editor` (components F101) |
| Til | indholdsredigering i et CMS: embeds, mediebrowser, snippets, interactives, AI, korrektur | admin-redigering (nyheder, Om os): overskrifter, fed/kursiv, lister, links, billeder |
| Udvidelse | udbydere injiceret udefra (F213.2) | **add-ons/plugins** (ny: components bygger mekanismen) |
| Stavekontrol | indbygget korrektur (AI, `proofread-plugin.ts`) | **valgfri tilføjelse** (F213.6) |

Konsekvens: den store pakke bliver IKKE et lag oven på den lette; de to er adskilte valg. Den lette skal forblive let — add-ons er valgfrie og kun med når en app beder om dem.

## Åbne spørgsmål (hos components)
1. Pakkenavn og -grænse for den store (components afgør).
2. Plugin-API'et til `@broberg/editor` ejes af components; cms leverer stavekontrol-tilføjelsen (F213.6) når API'et findes.
3. Embed-formater: cms' (`{{svg:slug|billedtekst}}`) og `@broberg/editor`s (`:::navn {attr}:::`) er forskellige markdown-former. Skal de kunne læse hinandens indhold, eller er det to adskilte formater? (Kun relevant hvis en app bruger begge.)
4. Størrelse: hverken den store eller den lette har fået en målt størrelse endnu. «Let» er et krav, ikke en påstand; F213.6 og F213.2 måler den.

## Risiko
- 4.651 linjer med 237 oversættelseskald og 9 API-afhængigheder: løftet skal ske uden at ændre adfærd i cms-admin (2.412 tests + Lens-flows er porten).
- F150 (paste-sanitering) er In progress i samme fil; skal lande først eller flyttes med.
- En editor der tilføjer et tomt afsnit ved load giver falsk ændring (kendt fælde #3230) — round-trip-testen er porten.

## Reuse
Discovery/roster: `@broberg/editor` (components F101) findes og er den naturlige base; fd-sundhed bruger den (F025.10 Done). Intet nævnt i `consumers.json`. Planen genbruger kernen frem for at lave en anden; om den skal være et separat valg er F213.1's spørgsmål.
