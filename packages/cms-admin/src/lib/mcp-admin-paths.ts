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
import { isSafeId } from "./active-site-cookie";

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

/**
 * Security W49 H1 — headers for the MCP route's calls to its own HTTP API.
 *
 * The service token alone makes the proxy fall back to the registry's DEFAULT site, so a key bound
 * to site A used to deploy, translate and run agents on the default site. The org and site of the
 * key's session go with every call (the proxy turns them into the active-site cookies). The
 * single-site install (`default`/`default`) names nothing: the default IS its site. Both ids end up
 * in a cookie, so they must be plain ids.
 */
export function internalCallHeaders(serviceToken: string, site: { orgId: string; siteId: string }): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "x-cms-service-token": serviceToken };
  if (site.orgId === "default" && site.siteId === "default") return headers;
  if (!isSafeId(site.orgId) || !isSafeId(site.siteId)) throw new InvalidIdError();
  headers["x-cms-active-org"] = site.orgId;
  headers["x-cms-active-site"] = site.siteId;
  return headers;
}
