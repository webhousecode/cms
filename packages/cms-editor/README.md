# @broberg/cms-editor

The `@webhouse/cms` rich-text editor as a package (F213). **Not published yet** (`private: true`) — F213.2 lifts the editor out of cms-admin step by step.

Rule: the package source knows no cms-admin. No `@/` import, no `fetch("/api/…")`. Everything the editor used to reach into cms-admin for is a provider in `src/providers.ts`; a tool whose provider is missing answers with a translated `ProviderMissingError` instead of crashing. `src/__tests__/no-admin-coupling.test.ts` enforces it.

Two editors, not one layer (D-84a8cd): this is the large one; `@broberg/editor` (components) is the light one.
