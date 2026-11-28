/**
 * Security W48 H1 — an id that arrives in a URL or request body must never be
 * spliced into a file path unchecked. `GET /api/cms/agents/..%2F..%2F_data%2Fusers`
 * reached `path.join(dir, "../../_data/users.json")` and returned the user list.
 *
 * Every store that keeps `<dir>/<id>.json` builds the path through `jsonPathIn`.
 * The allow-list is the one thing that closes the class: letters, digits, `_`
 * and `-` only — never a dot, slash, backslash or NUL — so no id can name
 * anything but a file directly inside `dir`.
 *
 * (`active-site-cookie.ts` has a stricter lowercase-only variant for org/site
 * ids; form names can be camelCase, so file ids get their own.)
 */
import path from "path";

const SAFE_FILE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export class InvalidIdError extends Error {
  constructor() {
    super("Invalid id"); // i18n-ignore: internal guard; routes answer 400/404 with their own translated text
    this.name = "InvalidIdError";
  }
}

export function isSafeFileId(v: unknown): v is string {
  return typeof v === "string" && SAFE_FILE_ID.test(v);
}

/** `<dir>/<id>.json`, or throw `InvalidIdError`. */
export function jsonPathIn(dir: string, id: unknown): string {
  if (!isSafeFileId(id)) throw new InvalidIdError();
  const file = path.join(dir, `${id}.json`);
  // Belt and braces: the allow-list already excludes separators, this proves it.
  if (path.dirname(file) !== path.resolve(dir) && path.dirname(file) !== path.normalize(dir)) {
    throw new InvalidIdError();
  }
  return file;
}
