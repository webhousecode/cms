import { useEffect, useRef, useState } from "react";
import { useEditorProviders, useT } from "./context";
import type { InternalLink } from "./providers";

/* ─── Link dialog with internal-page autocomplete ───────────── */
export function LinkPopup({ onConfirm, onRemove, onClose, initial }: {
  onConfirm: (url: string) => void;
  onRemove: () => void;
  onClose: () => void;
  initial: string;
}) {
  const t = useT();
  const { links } = useEditorProviders();
  const [url, setUrl] = useState(initial);
  const [suggestions, setSuggestions] = useState<InternalLink[]>([]);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { inputRef.current?.focus(); inputRef.current?.select(); }, []);

  // Fetch suggestions whenever url changes
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    // Don't suggest for pure external URLs (already has a full https:// scheme)
    const isExternal = /^https?:\/\/\S{8,}/.test(url);
    if (!url.trim() || isExternal) { setSuggestions([]); setShowSuggestions(false); return; }

    debounceRef.current = setTimeout(async () => {
      try {
        if (!links) { setSuggestions([]); return; } // no provider: plain URL entry, no suggestions
        const data: InternalLink[] = await links.suggest(url);
        setSuggestions(Array.isArray(data) ? data : []);
        setSelectedIdx(0);
        setShowSuggestions(true);
      } catch { setSuggestions([]); }
    }, 150);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [url, links]);

  function confirm(href: string) {
    setShowSuggestions(false);
    onConfirm(href);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (showSuggestions && suggestions.length > 0) {
      if (e.key === "ArrowDown") { e.preventDefault(); setSelectedIdx((i) => Math.min(i + 1, suggestions.length - 1)); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setSelectedIdx((i) => Math.max(i - 1, 0)); return; }
      if (e.key === "Enter") { e.preventDefault(); confirm(suggestions[selectedIdx].url); return; }
      if (e.key === "Escape") { setShowSuggestions(false); return; }
    }
    if (e.key === "Enter") { e.preventDefault(); confirm(url); }
    if (e.key === "Escape") onClose();
  }

  return (
    <div
      style={{ position: "absolute", top: "calc(100% + 6px)", left: 0, zIndex: 50, backgroundColor: "var(--card)", border: "1px solid var(--border)", borderRadius: "0.75rem", padding: "0.75rem", minWidth: "320px", boxShadow: "0 8px 24px rgba(0,0,0,0.4)" }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <p style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", marginBottom: "0.5rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.05em" }}>
        {t("editor.richText.link.heading")}
      </p>

      {/* Input */}
      <div style={{ position: "relative" }}>
        <input
          data-testid="link-url-input"
          ref={inputRef}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => url && !(/^https?:\/\/\S{8,}/.test(url)) && setShowSuggestions(suggestions.length > 0)}
          placeholder={t("editor.richText.link.placeholder")}
          style={{ width: "100%", padding: "0.4rem 0.625rem", borderRadius: "0.5rem", border: "1px solid var(--input)", backgroundColor: "transparent", color: "var(--foreground)", fontSize: "0.875rem", outline: "none", marginBottom: showSuggestions && suggestions.length > 0 ? "0" : "0.5rem", boxSizing: "border-box" }}
        />

        {/* Suggestions dropdown */}
        {showSuggestions && suggestions.length > 0 && (
          <div style={{ position: "relative", marginBottom: "0.5rem", border: "1px solid var(--border)", borderTop: "none", borderRadius: "0 0 0.5rem 0.5rem", overflow: "hidden", maxHeight: "200px", overflowY: "auto" }}>
            {suggestions.map((s, i) => (
              <button
                data-testid="link-suggestion-button"
                key={s.url}
                type="button"
                onMouseDown={(e) => { e.preventDefault(); confirm(s.url); }}
                onMouseEnter={() => setSelectedIdx(i)}
                style={{
                  width: "100%", textAlign: "left", padding: "0.5rem 0.75rem",
                  background: i === selectedIdx ? "var(--accent)" : "var(--card)",
                  border: "none", cursor: "pointer",
                  borderTop: i === 0 ? "none" : "1px solid var(--border)",
                  display: "flex", flexDirection: "column", gap: "0.1rem",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <span style={{ fontSize: "0.8rem", color: "var(--foreground)", fontWeight: i === selectedIdx ? 500 : 400 }}>
                    {s.title}
                  </span>
                  {s.status === "draft" && (
                    <span style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", background: "var(--muted)", color: "var(--muted-foreground)", fontFamily: "monospace" }}>{t("editor.richText.link.draft")}</span>
                  )}
                </span>
                <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "var(--muted-foreground)" }}>
                  {s.url} · {s.collectionLabel}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Actions */}
      <div style={{ display: "flex", gap: "0.5rem" }}>
        <button
          data-testid="link-apply-button"
          type="button"
          onClick={() => confirm(url)}
          style={{ flex: 1, padding: "0.375rem 0.75rem", borderRadius: "0.5rem", backgroundColor: "var(--primary)", color: "var(--primary-foreground)", fontSize: "0.8rem", fontWeight: 600, border: "none", cursor: "pointer" }}
        >
          {t("editor.richText.link.apply")}
        </button>
        {initial && (
          <button
            data-testid="link-remove-button"
            type="button"
            onClick={onRemove}
            style={{ padding: "0.375rem 0.75rem", borderRadius: "0.5rem", backgroundColor: "transparent", color: "var(--destructive)", fontSize: "0.8rem", border: "1px solid var(--destructive)", cursor: "pointer" }}
          >
            {t("editor.richText.link.remove")}
          </button>
        )}
      </div>
    </div>
  );
}
