# @broberg/cms-editor

The `@webhouse/cms` rich-text editor as a package (F213). **Not published yet** (`private: true`) — F213.2 lifts the editor out of cms-admin step by step.

Rule: the package source knows no cms-admin. No `@/` import, no `fetch("/api/…")`. Everything the editor used to reach into cms-admin for is a provider in `src/providers.ts`; a tool whose provider is missing answers with a translated `ProviderMissingError` instead of crashing. `src/__tests__/no-admin-coupling.test.ts` enforces it.

Two editors, not one layer (D-84a8cd): this is the large one; `@broberg/editor` (components) is the light one.

## Size (measured 2 Dec 2026)

esbuild, minified, bundled, `react`/`preact` external — the same method components used for the light editor:

| | min | gzip |
|---|---|---|
| `@broberg/cms-editor` (this, the big one) | 1,131,436 B | **343,413 B** |
| `@broberg/editor` (the light one, components' measurement 1 Dec) | 471,201 B | 148,283 B |

The difference (≈ 195 KB gzip) is the CMS tooling: nine embed nodes, Leaflet (loaded lazily at runtime, but counted here), the media/link/snippet pickers, the AI bubble menu, proofreading, tables and the lucide icons. `size-budget.json` is the CI budget: `src/__tests__/size-budget.test.ts` fails on growth over 5 % unless the budget changes in the same commit, and fails if the budget file is removed.

## Providers

The host passes an `EditorProvider` with what it has. `media`, `links`, `snippets`, `blocks`, `interactives` (with an optional `previewUrl`), `aiMedia`, `proofread`, `rewrite`, `renderImageAiMetadata`, `getDocLocale`, `capabilities`, `notify` and `t` are all optional; an active tool without its provider reports a translated error through `notify` instead of throwing. Tailwind: the host's Tailwind must scan this package's `dist` for its class names.
