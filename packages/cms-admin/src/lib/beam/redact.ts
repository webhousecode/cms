/**
 * Security W45 H1 — what a beam archive may carry out of `_data/`.
 *
 * One function for both transports (export = download, push = send to another
 * server), so the two cannot drift apart again: before this, push kept its own
 * copy of the strip loop and export had a list that missed the backup
 * credentials, the PSI/geo keys, the MCP keys (wrong file name, and a shape the
 * array branch never reached), the GitHub service token, the page-build webhook
 * secret and the pending invitation tokens.
 *
 * Secret FILES are left out entirely rather than redacted: a placeholder written
 * back into mcp-config.json by the importer would be a valid, guessable MCP key.
 * The receiving site creates its own keys and tokens.
 */
import { BEAM_REDACTED, SECRET_FIELDS } from "./types";
import { isSecretConfigKey } from "../site-config-redact";

/** Files in `_data/` whose whole purpose is to hold a credential. Never archived. */
export const EXCLUDED_DATA_FILES = new Set([
  "mcp-config.json", // MCP API keys, in `keys: [{ key }]`
  "mcp-keys.json", // the name the old redaction list used; kept so a stray copy is never shipped
  "github-service-token.json",
  "page-build-webhook-secret.json",
  "invitations.json", // pending invitation tokens = a way to become a member
  "beam-tokens.json", // push already skipped it; export did not
  // Instance-level credential stores. They sit in a site's `_data/` on some
  // installs (legacy copies) and the first version of this fix missed them; a
  // live export of webhouse.app still carried all four:
  "users.json", // password hashes, TOTP secrets, passkeys — for every user on the instance
  "access-tokens.json", // the API-token list (hashes + prefixes)
  "device_tokens.json", // push device tokens
  "mcp-servers.json", // MCP server spawn commands + env
]);

/** `users.json.bak`, `mcp-config.json.bak`, ... — a backup holds the same secrets. */
const BACKUP_SUFFIX = /\.bak$/i;

const INSTANCE_CREDENTIAL_FILES = ["users.json", "access-tokens.json", "device_tokens.json", "mcp-servers.json"];

/** A store that holds credentials of the whole server (incl. its `.bak` and similar copies). */
export function isInstanceCredentialFile(entry: string): boolean {
  return INSTANCE_CREDENTIAL_FILES.some((f) => entry === f || entry.startsWith(`${f}.`));
}

export type RedactedDataFile =
  | { include: false }
  | { include: true; content: string; secrets: string[] };

/**
 * Decide what to put in the archive for one top-level `_data/<entry>` file.
 *
 *  - an excluded file               → `{ include: false }`
 *  - a file with a known secret list → parsed, secrets redacted; if it does not
 *    parse it is excluded (a secret-bearing file is never copied raw)
 *  - anything else                  → unchanged
 */
export function redactDataFile(entry: string, content: string): RedactedDataFile {
  if (EXCLUDED_DATA_FILES.has(entry) || BACKUP_SUFFIX.test(entry)) return { include: false };

  const named = SECRET_FIELDS[entry];
  if (!named) return { include: true, content, secrets: [] };

  let obj: unknown;
  try {
    obj = JSON.parse(content);
  } catch {
    return { include: false };
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { include: false };

  const o = obj as Record<string, unknown>;
  const secrets: string[] = [];
  for (const key of Object.keys(o)) {
    const v = o[key];
    if (!(named.includes(key) || isSecretConfigKey(key))) continue;
    if (typeof v === "string") {
      if (v === "" || v === BEAM_REDACTED) continue;
      o[key] = BEAM_REDACTED;
      secrets.push(key.toUpperCase());
    } else if (v && typeof v === "object") {
      // webhook lists, per-server env: nothing a placeholder could stand in for
      delete o[key];
      secrets.push(key.toUpperCase());
    }
    // booleans / numbers / null are settings, not credentials
  }
  if ("mcpServers" in o) {
    delete o.mcpServers; // spawn commands + env; same rule as stripSecretsForNonAdmin
    secrets.push("MCPSERVERS");
  }
  return { include: true, content: JSON.stringify(o, null, 2), secrets };
}
