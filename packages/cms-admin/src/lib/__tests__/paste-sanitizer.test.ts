import { describe, it, expect } from "vitest";
import { sanitizeWordPasteHtml } from "../paste-sanitizer";

describe("sanitizeWordPasteHtml — F150 Word/Office paste cleanup", () => {
  it("unwraps the sanneandersen span-wrapped markdown, preserving inner markdown", () => {
    // Ground-truth payload pattern from prod (products/fordjelsen.json).
    const input =
      "<span>*Undervisning hjemme hos dig selv via Zoom.*</span>\n\n" +
      "<span>**<u>1. En sund – og god forløjelse – er grundlaget for al liv.</u>**</span>";
    const out = sanitizeWordPasteHtml(input);
    expect(out).not.toContain("<span>");
    expect(out).not.toContain("</span>");
    // inner markdown + intentional <u> survive intact
    expect(out).toContain("*Undervisning hjemme hos dig selv via Zoom.*");
    expect(out).toContain("**<u>1. En sund");
    expect(out).toContain("</u>**");
  });

  it("removes XML-namespace tags like <o:p>", () => {
    expect(sanitizeWordPasteHtml("<p>hi<o:p></o:p></p>")).toBe("<p>hi</p>");
    expect(sanitizeWordPasteHtml("<o:p>keep</o:p>")).toBe("keep");
  });

  it("unwraps <font> tags but keeps their content", () => {
    expect(sanitizeWordPasteHtml('<font face="Arial" size="3">hello</font>')).toBe("hello");
  });

  it("strips Office conditional comments and fragment markers", () => {
    const input =
      "<!--[if gte mso 9]><xml><o:OfficeDocumentSettings/></xml><![endif]-->" +
      "<!--StartFragment-->text<!--EndFragment-->";
    expect(sanitizeWordPasteHtml(input)).toBe("text");
  });

  it("strips downlevel-revealed conditional comments", () => {
    expect(sanitizeWordPasteHtml("<![if !mso]>x<![endif]>")).toBe("x");
  });

  it("removes mso-* style declarations but keeps real ones", () => {
    const out = sanitizeWordPasteHtml('<p style="margin:0; mso-pagination:none">x</p>');
    expect(out).toBe('<p style="margin:0">x</p>');
  });

  it("drops a style attribute that becomes empty after mso stripping, then unwraps the bare span", () => {
    const out = sanitizeWordPasteHtml('<span style="mso-fareast-language:DA">x</span>');
    expect(out).toBe("x");
  });

  it('removes class="Mso…" attributes', () => {
    expect(sanitizeWordPasteHtml('<p class="MsoNormal">x</p>')).toBe("<p>x</p>");
  });

  it("drops Word <style> and <xml> blocks wholesale", () => {
    const input = "<style>p{mso-x:1}</style><xml><w:WordDocument/></xml><p>body</p>";
    expect(sanitizeWordPasteHtml(input)).toBe("<p>body</p>");
  });

  // ── edge guards: never destroy intent ──

  it("preserves a deliberate color span (TextStyle/Color)", () => {
    const input = '<span style="color:#f00">red</span>';
    expect(sanitizeWordPasteHtml(input)).toBe(input);
  });

  it("preserves a background-color span", () => {
    const input = '<span style="background-color:#ff0">hi</span>';
    expect(sanitizeWordPasteHtml(input)).toBe(input);
  });

  it("preserves a color span even when it also carried mso noise", () => {
    const out = sanitizeWordPasteHtml('<span style="mso-x:1; color:#0f0">g</span>');
    expect(out).toBe('<span style="color:#0f0">g</span>');
  });

  it("preserves spans with a real class/id/data attribute", () => {
    expect(sanitizeWordPasteHtml('<span class="badge">x</span>')).toBe('<span class="badge">x</span>');
    expect(sanitizeWordPasteHtml('<span data-foo="1">x</span>')).toBe('<span data-foo="1">x</span>');
  });

  it("leaves clean third-party HTML untouched", () => {
    const input = '<strong>bold</strong> and <a href="https://x.com">link</a><ul><li>a</li><li>b</li></ul>';
    expect(sanitizeWordPasteHtml(input)).toBe(input);
  });

  it("returns empty and plain input unchanged", () => {
    expect(sanitizeWordPasteHtml("")).toBe("");
    expect(sanitizeWordPasteHtml("just text")).toBe("just text");
  });

  it("fully unwraps nested noise-only spans", () => {
    expect(sanitizeWordPasteHtml("<span><span>deep</span></span>")).toBe("deep");
  });

  it("keeps a semantic color span while unwrapping a noise span around it", () => {
    const out = sanitizeWordPasteHtml('<span><span style="color:#f00">red</span></span>');
    expect(out).toBe('<span style="color:#f00">red</span>');
  });

  // Found by the F150.1 review (1/12-2026): three ways a realistic Word paste
  // still came out dirty or broken. Each case below was measured red first.
  describe("realistic Word pastes", () => {
    it("unwraps EVERY noise span, however many there are (the loop used to stop after 100 replacements)", () => {
      const n = 300;
      const html = Array.from({ length: n }, (_, i) => `<p><span>word${i}</span></p>`).join("");
      const out = sanitizeWordPasteHtml(html);
      expect(out.match(/<span/g)).toBeNull();
      // nothing lost, order kept
      for (const i of [0, 99, 100, 101, 250, n - 1]) expect(out).toContain(`<p>word${i}</p>`);
    });

    it("unwraps deeply nested noise spans too", () => {
      const depth = 150;
      const html = "<span>".repeat(depth) + "inner" + "</span>".repeat(depth);
      expect(sanitizeWordPasteHtml(html)).toBe("inner");
    });

    it("keeps a semantic span while still unwrapping the noise around it", () => {
      const html = `<span><span style="color:#f00">red</span></span><span>plain</span>`;
      const out = sanitizeWordPasteHtml(html);
      expect(out).toContain(`<span style="color:#f00">red</span>`);
      expect(out).toContain("plain");
      expect(out).not.toMatch(/<span>/);
    });

    it("keeps the ORIGINAL quote when it rewrites a style attribute (Word writes style='…font-family:\"Calibri\"…')", () => {
      const html = `<p style='margin:0cm;font-family:"Calibri",sans-serif;mso-line-height-alt:12pt'>hej</p>`;
      const out = sanitizeWordPasteHtml(html);
      expect(out).not.toMatch(/mso-/);
      // a well-formed attribute: it must survive a real HTML parse with the value intact
      expect(out).toBe(`<p style='margin:0cm; font-family:"Calibri",sans-serif'>hej</p>`);
    });

    it("does not split a declaration on a semicolon inside url(...)", () => {
      const html = `<p style="background:url(data:image/png;base64,AAAA);mso-x:1">hej</p>`;
      const out = sanitizeWordPasteHtml(html);
      expect(out).toContain("url(data:image/png;base64,AAAA)");
      expect(out).not.toMatch(/mso-/);
    });

    it("leaves a style attribute BYTE-FOR-BYTE alone when it has no mso- declaration", () => {
      const html = `<p style="color:red;text-align:center">a</p><span>x</span>`;
      expect(sanitizeWordPasteHtml(html)).toContain(`<p style="color:red;text-align:center">`);
    });
  });
});

// F150.2 — malformed/hostile paste must not make the editor hang.
describe("sanitizeWordPasteHtml — linear time on unterminated markup (F150.2)", () => {
  const SIZE = 140_000;
  const LIMIT_MS = 300; // measured before the fix: 1.8–4.5 s per case
  const cases: Record<string, string> = {
    "unterminated <span": "<span ".repeat(SIZE / 6),
    "unterminated <font": "<font ".repeat(SIZE / 6),
    "unterminated <style>": "<style>".repeat(SIZE / 7),
    "unterminated <xml>": "<xml>".repeat(SIZE / 5),
    "unterminated comment": "<!--".repeat(SIZE / 4),
    "unterminated <o:p": "<o:p ".repeat(SIZE / 5),
    "unterminated mso style attribute": ` style="mso-a:1`.repeat(SIZE / 14),
  };

  it.each(Object.entries(cases))("%s finishes within the time limit", (_name, html) => {
    const t = performance.now();
    sanitizeWordPasteHtml(html);
    expect(performance.now() - t).toBeLessThan(LIMIT_MS);
  });

  it("still removes a properly closed <style> block that follows unterminated ones", () => {
    expect(sanitizeWordPasteHtml("<p>a</p><style>x{}</style><p>b</p>")).toBe("<p>a</p><p>b</p>");
  });

  it("still removes a closed comment and a closed <xml> block", () => {
    expect(sanitizeWordPasteHtml("<p>a<!-- c -->b<xml>q</xml>c</p>")).toBe("<p>abc</p>");
  });

  it("keeps working on valid markup that comes after a stray '<span ' with no '>'", () => {
    const out = sanitizeWordPasteHtml("<span <p>x <span>y</span></p>");
    expect(out).toContain("<p>x y</p>");
  });
});
