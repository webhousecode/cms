/**
 * F150 — Paste formatting sanitization.
 *
 * Strips Microsoft Word / Office clipboard cruft from pasted HTML *before*
 * ProseMirror parses it, so the junk never reaches the editor schema and never
 * round-trips into stored Markdown (the editor serialises with `html: true`,
 * which otherwise re-emits leftover inline wrappers as literal `<span>` text on
 * public sites — the sanneandersen "fordjelsen" bug).
 *
 * Pure string transform on purpose: no DOM dependency, so it runs unchanged in
 * the browser paste path AND is unit-testable under the repo's `node` vitest env.
 *
 * What it removes:
 *  - Office conditional comments + all HTML comments (StartFragment/EndFragment)
 *  - `<style>` / `<xml>` blocks Word injects
 *  - XML-namespace tags: `<o:p>`, `<w:…>`, `<m:…>`, `<v:…>`, `<st1:…>`, …
 *  - `<font>` tags (unwrapped — content kept)
 *  - `mso-*` declarations inside `style=""` (and the attribute if it empties)
 *  - `class="Mso…"` attributes
 *  - noise-only `<span>` wrappers (unwrapped — content kept)
 *
 * What it preserves:
 *  - all real content + intentional inline markup (`<u>`, `<strong>`, `<a>`, …)
 *  - spans that carry a deliberate `color`/`background-color` (TextStyle/Color),
 *    or a real `class`/`id`/`data-*` attribute
 */

/**
 * Split a CSS declaration list on the `;` that END a declaration, not on one
 * inside `url(data:image/png;base64,…)` or inside a quoted value. A plain
 * `.split(";")` cut a data URI in two and re-joined it with a space.
 */
function splitCssDeclarations(css: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let depth = 0;
  let quote = "";
  for (const ch of css) {
    if (quote) {
      cur += ch;
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === ";" && depth === 0) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

/**
 * Remove every `open … close` block. A plain `/open[\s\S]*?close/g` rescans to the
 * end of the input for EVERY unterminated opener — quadratic on a hostile or
 * truncated paste (140 KB of `<style>` took seconds). Here, once no closer
 * exists after a position, none exists for any later opener either, so we stop:
 * one pass, linear.
 */
function removeBlocks(html: string, open: RegExp, close: RegExp): string {
  const openG = new RegExp(open.source, "gi");
  const closeG = new RegExp(close.source, "gi");
  let out = "";
  let pos = 0;
  for (;;) {
    openG.lastIndex = pos;
    const o = openG.exec(html);
    if (!o) break;
    closeG.lastIndex = o.index + o[0].length;
    const c = closeG.exec(html);
    if (!c) break; // no closer anywhere after this opener → leave the rest as is
    out += html.slice(pos, o.index);
    pos = c.index + c[0].length;
  }
  return out + html.slice(pos);
}

/** Remove `mso-*` declarations from a CSS string; return the cleaned remainder. */
function stripMsoFromCss(css: string): string {
  return splitCssDeclarations(css)
    .map((d) => d.trim())
    .filter((d) => d.length > 0)
    .filter((d) => !/^mso-/i.test((d.split(":")[0] ?? "").trim()))
    .join("; ");
}

/** True if a span's attribute string carries something worth keeping the span for. */
function spanIsSemantic(attrs: string): boolean {
  // a deliberate colour (covers `color:` and `background-color:`)
  if (/\bcolor\s*:/i.test(attrs)) return true;
  // a real structural attribute another feature may rely on
  if (/\s(?:class|id|data-[\w-]+)\s*=/i.test(attrs)) return true;
  return false;
}

/** Unwrap noise-only `<span>` wrappers from innermost out, keeping semantic ones. */
function unwrapNoiseSpans(html: string): string {
  // Match an innermost span (its content holds no further `<span` opening).
  // GLOBAL: one pass unwraps every innermost span in the document. Without the
  // flag a pass replaced a single span and the 100-pass guard below meant a long
  // Word paste (hundreds of spans) kept everything after the 100th. Passes now
  // follow NESTING depth, not the number of spans.
  // `[^<>]*` (not `[^>]*`): a stray `<span ` with no `>` must stop at the next
  // tag instead of scanning to the end of the input (F150.2, linear time).
  const innermost = /<span((?:\s[^<>]*)?)>((?:(?!<span)[\s\S])*?)<\/span>/gi;
  let out = html;
  let prev = "";
  let guard = 0;
  while (out !== prev && guard < 1000) {
    prev = out;
    out = out.replace(innermost, (_m, attrs: string, inner: string) =>
      spanIsSemantic(attrs)
        ? // park kept spans under a placeholder so the loop can't re-match them
          `<keptspan${attrs}>${inner}</keptspan>` // i18n-ignore: internal HTML placeholder markup
        : inner,
    );
    guard++;
  }
  // restore parked spans
  return out.replace(/<keptspan/gi, "<span").replace(/<\/keptspan>/gi, "</span>");
}

/**
 * Sanitise pasted HTML, removing Word/Office cruft while preserving real
 * content and intentional formatting. Safe to call on any pasted HTML.
 */
export function sanitizeWordPasteHtml(html: string): string {
  if (!html) return html;
  // Quick exit: nothing that looks like Office cruft → return untouched.
  if (!/<(?:o|w|m|v|st1|x):|<font\b|mso-|class=["']?Mso|<span\b|<!--|<!\[|<style\b|<xml\b/i.test(html)) {
    return html;
  }

  let out = html;

  // 1. Drop `<style>` and `<xml>` blocks Word injects wholesale.
  out = removeBlocks(out, /<style\b/, /<\/style>/);
  out = removeBlocks(out, /<xml\b/, /<\/xml>/);

  // 2. Drop all HTML comments (incl. Office conditional `<!--[if …]>…<![endif]-->`
  //    and StartFragment/EndFragment markers) + downlevel-revealed `<![if]>` forms.
  out = removeBlocks(out, /<!--/, /-->/);
  out = out.replace(/<!\[(?:end)?if[^\]]*\]>/gi, "");

  // 3. Drop XML-namespace tags (`<o:p>`, `<w:…>`, …) — open + close, keep content.
  out = out.replace(/<\/?[a-z]+:[^<>]*>/gi, "");

  // 4. Unwrap `<font …>` tags — keep their content.
  out = out.replace(/<\/?font\b[^<>]*>/gi, "");

  // 5. Drop Office-generated `class="Mso…"` attributes.
  out = out.replace(/\sclass=("|')Mso[^"']*\1/gi, "");

  // 6. Strip `mso-*` declarations from style attributes; drop the attr if empty.
  //    Only attributes that actually carry an `mso-` declaration are rewritten
  //    (anything else stays byte-for-byte), and the rewrite keeps the ORIGINAL
  //    quote: Word writes `style='font-family:"Calibri"'`, and wrapping that in
  //    double quotes produced a broken attribute.
  out = out.replace(/\sstyle=("|')([\s\S]*?)\1/gi, (match, q: string, css: string) => {
    if (!/mso-/i.test(css)) return match;
    const cleaned = stripMsoFromCss(css);
    return cleaned ? ` style=${q}${cleaned}${q}` : ""; // i18n-ignore: HTML attribute
  });

  // 7. Unwrap noise-only spans (after step 6 mso-only spans are attribute-less).
  out = unwrapNoiseSpans(out);

  return out;
}
