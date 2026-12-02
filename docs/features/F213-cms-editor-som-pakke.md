# F213 — cms' richtext-editor som @broberg-pakke

## ÆNDRET 2/12-2026 — ÉT LAG (ejerens eget svar)
Christian på Decision Board 2/12 (svar på cms' spørgsmål 01a2363e): «Skift til ét lag: cms' funktioner som plugins på @broberg/editor». Det **erstatter** valget 1/12 om to editorer (D-84a8cd; ny beslutning foreslået, venter hans bekræftelse). To peers (fdaa, components) relæede først hans ord; cms spurgte ham selv, og hans eget svar er det der gælder.

**Konsekvens:**
- `@broberg/editor` (components F101) er den ENE motor. cms' funktioner — tabeller, mediebrowser, embeds, AI, korrektur, Word-paste — bliver **plugins** på den, hver på sin egen delsti, så kernen forbliver som målt (148.283 B gzip). Plugin-API'et er components F101.6 (~12/12-2026, estimat).
- `@broberg/cms-editor` (F213.2, Done, privat og aldrig udgivet) bliver IKKE et selvstændigt produkt. Den bevares som **opmåling og testkorpus**: rundturs-fixtures (14 embed-former + 164 værdier i examples/**), de 7 TipTap-fælder, no-provider-tests, størrelsesbudget og udbyder-typerne er kravspecifikationen til plugin-API'et og acceptporten for hvert plugin.
- F213.3–F213.6 omskrives til plugin-arbejde (se kortene). Intet af det bygges, før components' API står.

Det følgende er historik fra 1/12 og gælder kun hvor det ikke modsiger afsnittet her.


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

## Components' svar 1/12-2026 (intercom #58708, plan-doc components F101.6)
1. **Plugin-API i `@broberg/editor`:** `plugins:[...]` på `RichTextEditor`/`useEditor` (React + Preact, én implementering). En plugin tilføjer TipTap-udvidelser, værktøjslinje-knapper og et dekorationslag. Hver plugin ligger på sin egen delsti (`@broberg/editor/plugins/<navn>`), aldrig re-eksporteret fra kernen, med en bundle-test der beviser at kernen alene er uændret. **Klar at bygge imod den 8/12-2026 (components' estimat;** kommer lige efter F101.5, cardmems værktøjslinje).
2. **Stavekontrol først:** udbyderen gives af APPEN (en async funktion, fx bag `@broberg/ai-sdk`; aldrig bundlet i editoren); uden udbyder bruges browserens `spellcheck`-attribut. cms bygger sin `proofread-plugin.ts`-logik som **F213.6** mod API'et; components gennemgår og udgiver den som `@broberg/editor/plugins/proofread`.
3. **Den store:** navn **`@broberg/cms-editor`**, ejet af cms, bor i `webhousecode/cms` (samme præcedens som `@broberg/cms-inline-edit`). Grænse: bærer cms' blokke/medier/AI-værktøj, afhænger IKKE af `@broberg/editor`, og `@broberg/editor` afhænger aldrig af den: **to produkter, ikke lag.**
4. **Størrelse (målt af components 1/12, esbuild 0.24, minificeret, react/preact eksterne):** `/preact` 471.201 B min / **148.283 B gzip**; `/react` 471.186 / 148.275 B gzip. Det er næsten udelukkende TipTap/ProseMirror. Tallet bliver et CI-budget (fejl ved >5 % vækst medmindre budgettet opdateres i samme commit).

**Konsekvens at sige højt:** «Let» betyder ikke «bitte lille». Enhver TipTap-editor koster omkring 150 KB gzip, fordi motoren er TipTap/ProseMirror. Den lette er let i FORSTAND (ingen CMS-værktøj, valgfrie add-ons), og den store skal måles for at vide hvor meget oven i det den koster (F213.2).

## Afgjorte spørgsmål (F213.1)
- **Pakkenavn og -grænse:** `@broberg/cms-editor`, ejet af cms; to adskilte produkter (se ovenfor).
- **Embed-formater:** cms' embeds (`{{svg:slug|billedtekst}}` m.fl.) og `@broberg/editor`s blokke (`:::navn {attr}:::`) er **to adskilte formater**; der laves ingen oversættelse mellem dem. Begrundelse: ejeren har valgt to produkter, og en app vælger én. Konsekvens: skifter en app fra den ene til den anden, vises den andens embed-syntaks som rå tekst. Almindelig markdown (overskrifter, fed, lister, links, billeder) er fælles og læses af begge.

## Kortlægning af afhængigheder: hvad bliver en injiceret udbyder (F213.2)
| I dag i `rich-text-editor.tsx` | Bliver |
|---|---|
| `@/lib/utils` (klassenavne-hjælper) | intern hjælper i pakken |
| `@/lib/paste-sanitizer` (`sanitizeWordPasteHtml`) | flyttes ind i pakken (ren funktion; F150 skal lande først) |
| `@/lib/i18n-context` (237 `t()`-kald) | injiceret `t` + engelsk standardkatalog i pakken |
| `@/hooks/use-capabilities` | injiceret `capabilities` (hvilke værktøjer er tændt) |
| `@/components/ui/tooltip` | pakkens egen eller en injiceret slot |
| `@/components/media/ai-metadata-popover` | bliver i cms-admin; injiceres som slot |
| `/api/upload`, `/api/media` (8 kald) | `mediaProvider` (upload, liste, mediebrowser) |
| `/api/cms/snippets` (2) | `snippetProvider` |
| `/api/cms/blocks` | `blockProvider` |
| `/api/interactives` | `interactiveProvider` |
| `/api/internal-links` | `linkProvider` (sideførslag til links) |
| `/api/media/ai-meta`, `/api/media/ai-analyzed` | `aiMediaProvider` (valgfri) |
| `/api/cms/ai/proofread` | `proofreadProvider` (valgfri) |

## Risiko
- 4.651 linjer med 237 oversættelseskald og 9 API-afhængigheder: løftet skal ske uden at ændre adfærd i cms-admin (2.412 tests + Lens-flows er porten).
- F150 (paste-sanitering) er In progress i samme fil; skal lande først eller flyttes med.
- En editor der tilføjer et tomt afsnit ved load giver falsk ændring (kendt fælde #3230) — round-trip-testen er porten.

## Reuse
Discovery/roster: `@broberg/editor` (components F101) findes og er den naturlige base; fd-sundhed bruger den (F025.10 Done). Intet nævnt i `consumers.json`. Planen genbruger kernen frem for at lave en anden; om den skal være et separat valg er F213.1's spørgsmål.
