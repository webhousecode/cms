import { defaultT } from "./i18n/translate";

/**
 * F213.2 — everything the editor used to reach into cms-admin for.
 *
 * The package knows no endpoint, no `@/` module and no cms-admin context. The host app
 * hands in a provider per capability; a capability without a provider is simply not
 * offered (see `providerMissing`). Shapes mirror what rich-text-editor.tsx read from the
 * nine `/api/...` endpoints (+ the AI bubble menu's `/api/cms/ai/rewrite`) on 1 Dec 2026.
 */

/** One entry in the media library (`GET /api/media`). */
export interface MediaItem {
  name: string;
  url: string;
  isImage: boolean;
  mediaType?: string;
  size: number;
}

/** Upload one file, resolve to its public URL (`POST /api/upload`). */
export interface MediaProvider {
  upload(file: File, options?: { folder?: string }): Promise<{ url: string }>;
  list(): Promise<MediaItem[]>;
}

/** AI alt text / description per image — optional (`/api/media/ai-meta`, `/api/media/ai-analyzed`). */
export interface AiMediaProvider {
  /** All AI metadata, keyed by file url, for searching the media browser. */
  analyzed(): Promise<Record<string, unknown>>;
  /** Alt text per locale (`alts`) plus a legacy single `alt`, for one image. */
  meta(imageUrl: string): Promise<{ alt?: string; alts?: Record<string, string> } | null>;
}

/** A page the link field can suggest (`GET /api/internal-links?q=`). */
export interface InternalLink {
  title: string;
  url: string;
  collection?: string;
}

export interface LinkProvider {
  suggest(query: string): Promise<InternalLink[]>;
}

export interface Snippet {
  slug: string;
  title: string;
  [key: string]: unknown;
}

export interface SnippetProvider {
  /** `hasCollection` false hides the snippet tool altogether. */
  list(): Promise<{ hasCollection: boolean; snippets: Snippet[] }>;
}

export interface BlockSummary {
  slug: string;
  label: string;
  blockType: string;
}

export interface BlockProvider {
  list(): Promise<BlockSummary[]>;
}

export interface InteractiveSummary {
  id: string;
  title: string;
}

export interface InteractiveProvider {
  list(): Promise<InteractiveSummary[]>;
}

export interface ProofreadCorrection {
  [key: string]: unknown;
}

/** Proofreading of a plain-text run; optional (`POST /api/cms/ai/proofread`). */
export interface ProofreadProvider {
  proofread(text: string): Promise<{ corrections: ProofreadCorrection[]; language?: string }>;
}

/** Rewrite the selected text; optional (`POST /api/cms/ai/rewrite`). */
export interface RewriteProvider {
  rewrite(text: string, instruction: string): Promise<{ result: string }>;
}

/** Which toolbar tools the host switched on (replaces cms-admin's `useCapabilities`). */
export type EditorCapabilities = ReadonlySet<string>;

/** Translate a key, with `{name}`-style params. Default: the package's English catalog. */
export type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

/** Where the editor's toasts go (replaces cms-admin's `sonner`). Default: errors to console, successes dropped. */
export interface Notifier {
  success(message: string): void;
  error(message: string): void;
}

export interface EditorProviders {
  notify?: Notifier;
  media?: MediaProvider;
  aiMedia?: AiMediaProvider;
  links?: LinkProvider;
  snippets?: SnippetProvider;
  blocks?: BlockProvider;
  interactives?: InteractiveProvider;
  proofread?: ProofreadProvider;
  rewrite?: RewriteProvider;
  capabilities?: EditorCapabilities;
  t?: TranslateFn;
}

export type ProviderName = Exclude<keyof EditorProviders, "capabilities" | "t" | "notify">;

/** Thrown (never silently swallowed) when a tool needs a provider the host did not give. */
export class ProviderMissingError extends Error {
  readonly provider: ProviderName;
  constructor(provider: ProviderName, message: string) {
    super(message);
    this.name = "ProviderMissingError";
    this.provider = provider;
  }
}

const MISSING_KEY = "editor.provider.missing";

/** Build the clear, translated error for a missing provider (translation key `editor.provider.missing`). */
export function providerMissing(provider: ProviderName, t?: TranslateFn): ProviderMissingError {
  const message = (t ?? defaultT)(MISSING_KEY, { provider });
  return new ProviderMissingError(provider, message);
}

/** The provider, or throw `ProviderMissingError`. */
export function requireProvider<K extends ProviderName>(
  providers: EditorProviders,
  name: K,
): NonNullable<EditorProviders[K]> {
  const p = providers[name];
  if (!p) throw providerMissing(name, providers.t);
  return p as NonNullable<EditorProviders[K]>;
}
