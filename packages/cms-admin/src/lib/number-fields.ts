/**
 * Fields declared `type: "number"` hold NUMBERS.
 *
 * sanneandersen 2/12-2026: `priceDkk: "900"`, `durationMin: "60"` — stored as text, because the
 * admin's FieldEditor had no `number` case (its default branch is a text input) and nothing on
 * the write path looked at the declared type. A consumer testing `price > 0` got «no price»,
 * and a payment page rejected the treatments. Two halves, both here so there is one rule:
 *
 * - the admin's number field stores a number (`parseNumberInput`);
 * - the write routes turn a clean numeric string in a number field into a number
 *   (`coerceNumberFields`), so API/MCP/chat writers and old forms cannot reintroduce the text.
 *
 * Only the TYPE changes, never the amount: anything that is not a plain decimal number within the
 * safe-integer range is left exactly as written (no guessing, no rounding).
 */

export interface NumberCheckField {
  name: string;
  type?: string;
}

const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

/** A plain decimal string as a number — or `undefined` when it is anything else or would not survive as a number. */
function plainNumber(raw: string): number | undefined {
  const s = raw.trim();
  if (!PLAIN_NUMBER.test(s)) return undefined;
  const n = Number(s);
  if (!Number.isFinite(n)) return undefined;
  // A value the double cannot hold exactly would change the amount, not just the type.
  if (Number.isInteger(n) && !Number.isSafeInteger(n)) return undefined;
  if (String(n) !== normalise(s)) return undefined;
  return n;
}

/** The canonical text of a plain decimal string ("19.40" → "19.4", "-0" → "0") for the exactness check. */
function normalise(s: string): string {
  const [int = "", frac] = s.split(".");
  const neg = int.startsWith("-");
  const intDigits = int.replace(/^-/, "").replace(/^0+(?=\d)/, "");
  const fracDigits = frac === undefined ? "" : frac.replace(/0+$/, "");
  const body = fracDigits ? `${intDigits}.${fracDigits}` : intDigits;
  return neg && body !== "0" ? `-${body}` : body;
}

/** What the admin's number field stores for what the person typed: a number, or `undefined` (cleared / unreadable). */
export function parseNumberInput(raw: string): number | undefined {
  if (!raw.trim()) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

/** `data` with every clean numeric string in a number field turned into a number. Does not mutate. */
export function coerceNumberFields<T extends Record<string, unknown>>(fields: NumberCheckField[], data: T): T {
  let out: Record<string, unknown> | null = null;
  for (const f of fields) {
    if (f.type !== "number") continue;
    const v = data[f.name];
    if (typeof v !== "string") continue;
    const n = plainNumber(v);
    if (n === undefined) continue;
    out ??= { ...data };
    out[f.name] = n;
  }
  return (out ?? data) as T;
}
