/**
 * Markdown preview for the curation queue. The content can come from an editor or a model, so the
 * output must never carry markup of the author's own (Security W52 H4): everything is escaped first,
 * and each image/link/code span is set aside as a finished piece so that no later rule can write
 * inside its attributes.
 */
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderMarkdown(md: string): string {
  if (!md) return "";
  md = md.replace(/\u0000/g, "");
  const escaped = escapeHtml(md);
  const lines = escaped.split("\n");
  const out: string[] = [];
  let inList = false;
  let inPara = false;

  function closePara() { if (inPara) { out.push("</p>"); inPara = false; } }
  function closeList() { if (inList) { out.push("</ul>"); inList = false; } }

  // Finished pieces are set aside and put back last, so bold/italic can never reach into an attribute.
  const held: string[] = [];
  const hold = (html: string) => `\u0000${held.push(html) - 1}\u0000`;
  const restore = (s: string): string => s.replace(/\u0000(\d+)\u0000/g, (_m, i) => restore(held[Number(i)]!));
  const emphasis = (s: string): string =>
    s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, "<em>$1</em>");

  function inline(s: string): string {
    const withPieces = s
      // inline code
      .replace(/`([^`]+)`/g, (_m, code) =>
        hold(`<code style="background:var(--muted);padding:0.1rem 0.3rem;border-radius:3px;font-size:0.85em;">${code}</code>`))
      // images: ![alt](url) — guard against hallucinated URLs (anything that
      // isn't an absolute http(s), a site-relative path, or a data: URI)
      .replace(/!\[([^\]\u0000]*)\]\(([^)\u0000]+)\)/g, (_m, alt, url) => {
        const valid = /^(https?:\/\/|\/|data:image\/)/i.test(url);
        if (valid) {
          return hold(`<img src="${url}" alt="${alt}" style="max-width:100%;border-radius:8px;margin:0.5rem 0;" />`);
        }
        return hold(`<span style="display:inline-flex;align-items:center;gap:0.4rem;padding:0.4rem 0.7rem;margin:0.5rem 0;border:1px dashed var(--destructive);border-radius:6px;color:var(--destructive);font-size:0.75rem;">⚠ Invalid image URL <code style="opacity:0.7;">${url.slice(0, 60)}${url.length > 60 ? "…" : ""}</code></span>`);
      })
      // links: [text](url)
      .replace(/\[([^\]]+)\]\(([^)\u0000]+)\)/g, (_m, text, url) => {
        const href = /^(https?:\/\/|\/|#|mailto:)/i.test(url) ? url : "#";
        return hold(`<a data-testid="curation-preview-link" href="${href}" target="_blank" rel="noreferrer" style="color:var(--primary);text-decoration:underline;">${emphasis(text)}</a>`);
      });
    return restore(emphasis(withPieces));
  }

  for (const raw of lines) {
    const line = raw;
    if (line.trim() === "") { closePara(); closeList(); continue; }
    const h3 = line.match(/^###\s+(.+)/);
    const h2 = line.match(/^##\s+(.+)/);
    const h1 = line.match(/^#\s+(.+)/);
    const li = line.match(/^[-*]\s+(.+)/);
    const bq = line.match(/^>\s+(.+)/);
    if (h1) { closePara(); closeList(); out.push(`<h1 style="font-size:1.75rem;font-weight:700;margin:1.5rem 0 0.75rem;">${inline(h1[1])}</h1>`); continue; }
    if (h2) { closePara(); closeList(); out.push(`<h2 style="font-size:1.35rem;font-weight:700;margin:1.5rem 0 0.5rem;">${inline(h2[1])}</h2>`); continue; }
    if (h3) { closePara(); closeList(); out.push(`<h3 style="font-size:1.1rem;font-weight:600;margin:1.25rem 0 0.5rem;">${inline(h3[1])}</h3>`); continue; }
    if (li) {
      closePara();
      if (!inList) { out.push('<ul style="padding-left:1.25rem;margin:0.5rem 0;list-style:disc;">'); inList = true; }
      out.push(`<li style="margin:0.25rem 0;">${inline(li[1])}</li>`);
      continue;
    }
    if (bq) {
      closePara(); closeList();
      out.push(`<blockquote style="border-left:3px solid var(--border);padding-left:0.75rem;margin:0.75rem 0;color:var(--muted-foreground);font-style:italic;">${inline(bq[1])}</blockquote>`);
      continue;
    }
    closeList();
    if (!inPara) { out.push('<p style="margin:0.75rem 0;line-height:1.7;">'); inPara = true; }
    else { out.push("<br />"); } // i18n-ignore: HTML markup
    out.push(inline(line));
  }
  closePara(); closeList();
  return out.join("\n");
}
