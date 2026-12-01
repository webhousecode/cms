/**
 * F214 — the MCP admin endpoint receives `collection`, `slug` and `agentId` from
 * an AI client. They used to be spliced straight into a file path
 * (`listRevisions`) and into internal fetch URLs that carry the service token
 * (`translateDocument`, `runAgent`), so `../` could read a `.json` outside the
 * site or redirect the service-token call to another route.
 *
 * Every such value goes through the same allow-list as the agent stores
 * (`safe-file-id.ts`): letters, digits, `_` and `-` only.
 */
import path from "path";
import { InvalidIdError, isSafeFileId, jsonPathIn } from "./safe-file-id";

/** `<projectDir>/_revisions/<collection>/<slug>.json`, or throw `InvalidIdError`. */
export function revisionsFileFor(projectDir: string, collection: unknown, slug: unknown): string {
  if (!isSafeFileId(collection)) throw new InvalidIdError();
  return jsonPathIn(path.join(projectDir, "_revisions", collection), slug);
}

/** `/api/<segments…>` for an internal call; every segment must be a safe id. */
export function internalApiPath(...segments: unknown[]): string {
  for (const s of segments) if (!isSafeFileId(s)) throw new InvalidIdError();
  return `/api/${segments.join("/")}`;
}
