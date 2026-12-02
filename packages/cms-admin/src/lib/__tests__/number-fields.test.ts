import { describe, it, expect } from "vitest";
import { coerceNumberFields, parseNumberInput } from "../number-fields";

// sanneandersen 2/12-2026: fields declared type "number" were saved as TEXT ("900") because the
// admin had no number input — the default branch of FieldEditor is a text input — and nothing on
// the write path looked at the type. A consumer reading `price > 0` got "no price".

const FIELDS = [
  { name: "priceDkk", type: "number" },
  { name: "durationMin", type: "number" },
  { name: "order", type: "number" },
  { name: "title", type: "text" },
];

describe("coerceNumberFields", () => {
  it("turns clean numeric strings in number fields into numbers", () => {
    const out = coerceNumberFields(FIELDS, { priceDkk: "900", durationMin: "60", order: "10", title: "Qi gong" });
    expect(out).toEqual({ priceDkk: 900, durationMin: 60, order: 10, title: "Qi gong" });
    expect(typeof out.priceDkk).toBe("number");
  });

  it("handles decimals, negatives and surrounding whitespace", () => {
    const out = coerceNumberFields(FIELDS, { priceDkk: " 19.40 ", durationMin: "-5", order: "0" });
    expect(out).toEqual({ priceDkk: 19.4, durationMin: -5, order: 0 });
  });

  it("leaves real numbers untouched, including 0", () => {
    expect(coerceNumberFields(FIELDS, { priceDkk: 650, order: 0 })).toEqual({ priceDkk: 650, order: 0 });
  });

  it("leaves everything it cannot read as a plain number exactly as written (never guesses)", () => {
    const data = { priceDkk: "ca. 900", durationMin: "", order: "1e3", title: "12" };
    expect(coerceNumberFields(FIELDS, data)).toEqual(data);
  });

  it("never touches a field that is not declared number (a text field holding '12' stays text)", () => {
    expect(coerceNumberFields(FIELDS, { title: "12" }).title).toBe("12");
  });

  it("does not mutate its input and keeps absent fields absent", () => {
    const input = { priceDkk: "900" };
    const out = coerceNumberFields(FIELDS, input);
    expect(input.priceDkk).toBe("900");
    expect("durationMin" in out).toBe(false);
  });

  it("does not turn amounts that are not exactly representable into different numbers", () => {
    // the amount must be the same value, only the type changes
    const out = coerceNumberFields(FIELDS, { priceDkk: "9007199254740993" });
    expect(out.priceDkk).toBe("9007199254740993"); // beyond safe integer range: left as text, not silently changed
  });
});

describe("parseNumberInput (what the admin's number field stores)", () => {
  it("returns a number for typed digits", () => {
    expect(parseNumberInput("900")).toBe(900);
    expect(parseNumberInput("19.4")).toBe(19.4);
    expect(parseNumberInput("0")).toBe(0);
  });
  it("returns undefined when the field is cleared — so the key is dropped, not stored as ''", () => {
    expect(parseNumberInput("")).toBeUndefined();
    expect(parseNumberInput("   ")).toBeUndefined();
  });
  it("returns undefined for a half-typed value the browser reports as empty or unparsable", () => {
    expect(parseNumberInput("-")).toBeUndefined();
    expect(parseNumberInput("abc")).toBeUndefined();
  });
});
