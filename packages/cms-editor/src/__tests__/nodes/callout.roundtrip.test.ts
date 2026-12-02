// @vitest-environment happy-dom
import { describe, it, expect } from "vitest";
import { roundTrip } from "../helpers";
import { Callout } from "../../nodes/callout";

// F213.2 AC1 — a value written by cms-admin must survive load → save byte for byte.

const FIXTURES: Record<string, string> = {
  info: "> [!INFO]\n> Remember to back up.",
  warning: "> [!WARNING]\n> This **cannot** be undone.",
  tip: "> [!TIP]\n> Use *shortcuts* and `code` and [links](/docs).",
  "marks in the FIRST paragraph (the bug the test found)": "> [!INFO]\n> **Bold** start, *italic* and `code`, [a link](/x).",
};

describe("Callout markdown round trip", () => {
  it.each(Object.entries(FIXTURES))("%s is byte-identical after load + save", (_name, md) => {
    expect(roundTrip(md, [Callout]).trimEnd()).toBe(md);
  });

  it("surrounding markdown is untouched", () => {
    const md = "# Title\n\nBefore.\n\n> [!TIP]\n> Inside.\n\nAfter.";
    expect(roundTrip(md, [Callout]).trimEnd()).toBe(md);
  });

  it("negative control: without the Callout node the alert collapses into a plain quote", () => {
    // Proves this test can go red — it is the node, not the harness, that keeps the form.
    expect(roundTrip("> [!WARNING]\n> Text.", []).trimEnd()).not.toBe("> [!WARNING]\n> Text.");
  });
});
