import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState, useRef } from "react";
import { useT } from "../context";
import { DragHandle, useConfirmDelete, CtxBtn, CtxSep } from "../ui/shared";

/* ─── Video embed node + NodeView ───────────────────────────── */
function parseVideoEmbedSrc(url: string, startAt?: number): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const start = startAt && startAt > 0 ? startAt : 0;
    if (u.hostname.includes("youtube.com")) {
      const id = u.searchParams.get("v");
      if (!id) return null;
      return start ? `https://www.youtube.com/embed/${id}?start=${start}` : `https://www.youtube.com/embed/${id}`;
    }
    if (u.hostname === "youtu.be") {
      const id = u.pathname.slice(1);
      if (!id) return null;
      return start ? `https://www.youtube.com/embed/${id}?start=${start}` : `https://www.youtube.com/embed/${id}`;
    }
    if (u.hostname.includes("vimeo.com")) {
      const id = u.pathname.slice(1).split("/")[0];
      if (!id) return null;
      return start ? `https://player.vimeo.com/video/${id}#t=${start}s` : `https://player.vimeo.com/video/${id}`;
    }
  } catch { /* not valid yet */ }
  return null;
}

function VideoNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const { url, startAt, width, align } = node.attrs as {
    url: string; startAt: number; width: string | null; align: "left" | "center" | "right";
  };
  const [editing, setEditing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [nodeDragging, setNodeDragging] = useState(false);
  const [draft, setDraft] = useState(url);
  const [draftStart, setDraftStart] = useState(String(startAt || 0));
  const del = useConfirmDelete(deleteNode);
  const containerRef = useRef<HTMLDivElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const startX = useRef(0);
  const startW = useRef(0);

  // Focus URL input without triggering editor blur
  useEffect(() => {
    if (editing) {
      const t = setTimeout(() => urlInputRef.current?.focus(), 0);
      return () => clearTimeout(t);
    }
  }, [editing]);

  const embedSrc = parseVideoEmbedSrc(url, startAt);
  const currentAlign = align ?? "center";
  const effectiveWidth = width ?? "100%";

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    startX.current = e.clientX;
    const origW = containerRef.current?.offsetWidth ?? 600;
    startW.current = origW;
    setDragging(true);
    const cleanup = () => {
      setDragging(false);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("keydown", onEsc);
    };
    const onMove = (ev: MouseEvent) => {
      const newW = Math.max(200, startW.current + (ev.clientX - startX.current));
      updateAttributes({ width: `${Math.round(newW)}px` });
    };
    const onUp = () => cleanup();
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        updateAttributes({ width: origW ? `${origW}px` : null });
        cleanup();
      }
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("keydown", onEsc);
  };

  const confirm = () => {
    updateAttributes({ url: draft, startAt: parseInt(draftStart) || 0 });
    setEditing(false);
  };

  const wrapperStyle: React.CSSProperties = currentAlign === "left"
    ? { float: "left", width: effectiveWidth, margin: "0.75rem 1.5rem 0.75rem 0" }
    : currentAlign === "right"
    ? { float: "right", width: effectiveWidth, margin: "0.75rem 0 0.75rem 1.5rem" }
    : { display: "flex", justifyContent: "center", margin: "1rem 0", clear: "both" };

  return (
    <NodeViewWrapper
      draggable
      style={{ ...wrapperStyle, position: "relative" }}
      contentEditable={false}
      onDragStart={() => setNodeDragging(true)}
      onDragEnd={() => setNodeDragging(false)}
    >
      <DragHandle />
      {/* Container: no overflow:hidden so resize handle isn't clipped */}
      <div ref={containerRef} style={{ position: "relative", width: (currentAlign === "left" || currentAlign === "right") ? "100%" : effectiveWidth, maxWidth: "100%", borderRadius: "8px", border: selected ? "2px solid var(--primary)" : "1px solid var(--border)", backgroundColor: "var(--card)", transition: "border-color 150ms" }}>
        {/* Iframe wrapper: own overflow:hidden for rounded top corners */}
        <div style={{ borderRadius: "6px 6px 0 0", overflow: "hidden" }}>
          {embedSrc ? (
            <div style={{ position: "relative", paddingBottom: "56.25%", height: 0 }}>
              <iframe
                src={embedSrc}
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%" }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                title={t("editor.richText.video.embedTitle")}
              />
              {/* Overlay during resize OR node-drag — prevents iframe from stealing events */}
              {(dragging || nodeDragging) && <div style={{ position: "absolute", inset: 0, zIndex: 10, cursor: dragging ? "ew-resize" : "grabbing" }} />}
            </div>
          ) : (
            <div style={{ padding: "2rem", textAlign: "center", color: "var(--muted-foreground)", fontSize: "0.875rem" }}>
              {t("editor.richText.video.noValidUrl")}
            </div>
          )}
        </div>

        {/* Resize handle — absolute inside container (no overflow:hidden here), above footer */}
        {selected && !editing && (
          <div
            data-testid="video-resize-handle"
            title={t("editor.richText.dragToResize")}
            onMouseDown={handleResizeMouseDown}
            style={{
              position: "absolute", bottom: "36px", right: "4px",
              width: "18px", height: "18px", cursor: "se-resize", zIndex: 20,
              borderRadius: "3px", display: "flex", alignItems: "center", justifyContent: "center",
              backgroundColor: "var(--background)", border: "1px solid var(--border)",
              boxShadow: "0 1px 4px rgba(0,0,0,0.3)",
            }}
          >
            <svg width="8" height="8" viewBox="0 0 8 8">
              <circle cx="6" cy="2" r="1" fill="currentColor" opacity="0.5" />
              <circle cx="2" cy="6" r="1" fill="currentColor" opacity="0.5" />
              <circle cx="6" cy="6" r="1" fill="currentColor" opacity="0.5" />
            </svg>
          </div>
        )}

        {/* Footer */}
        <div style={{ display: "flex", alignItems: "center", gap: "2px", padding: "0.2rem 0.375rem", borderTop: "1px solid var(--border)", backgroundColor: "var(--muted)", borderRadius: "0 0 6px 6px" }}>
          {editing ? (
            <>
              <input data-testid="video-url-input" ref={urlInputRef} type="url" value={draft} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); confirm(); } if (e.key === "Escape") { e.preventDefault(); setEditing(false); } }}
                placeholder={t("editor.richText.video.urlPlaceholder")}
                style={{ flex: 1, minWidth: 0, fontSize: "0.75rem", padding: "0.2rem 0.5rem", borderRadius: "4px", border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontFamily: "monospace" }}
              />
              <span style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", whiteSpace: "nowrap", padding: "0 4px" }}>{t("editor.richText.video.start")}</span>
              <input data-testid="video-start-input" type="number" value={draftStart} onChange={(e) => setDraftStart(e.target.value)}
                min={0} placeholder="0"
                style={{ width: "52px", fontSize: "0.75rem", padding: "0.2rem 0.35rem", borderRadius: "4px", border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)" }}
              />
              <span style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", padding: "0 2px" }}>{t("editor.richText.video.seconds")}</span>
              <CtxSep />
              <CtxBtn title={t("editor.richText.ok")} active onClick={confirm}>✓</CtxBtn>
              <CtxBtn title={t("editor.richText.cancel")} onClick={() => setEditing(false)}>✕</CtxBtn>
            </>
          ) : (
            <>
              <span style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", padding: "0 4px", opacity: 0.6, flexShrink: 0 }}>
                {/* i18n-ignore: provider brand names */}
                {url.includes("youtu") ? "YouTube" : url.includes("vimeo") ? "Vimeo" : t("editor.richText.video.label")}
              </span>
              {startAt > 0 && (
                <span style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", fontFamily: "monospace", background: "var(--accent)", borderRadius: "3px", padding: "0.1rem 0.3rem", flexShrink: 0 }}>{t("editor.richText.video.startAt", { seconds: startAt })}</span>
              )}
              <span style={{ flex: 1 }} />
              <button data-testid="video-edit-button" type="button" onMouseDown={(e) => { e.preventDefault(); setDraft(url); setDraftStart(String(startAt || 0)); setEditing(true); }}
                style={{ fontSize: "0.7rem", padding: "0.15rem 0.375rem", borderRadius: "3px", border: "1px solid var(--border)", cursor: "pointer", background: "transparent", color: "var(--foreground)" }}>{t("editor.richText.edit")}</button>
              {del.confirming ? (
                <>
                  <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
                  <button data-testid="video-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }}
                    style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
                  <button data-testid="video-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }}
                    style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
                </>
              ) : (
                <button data-testid="video-delete-trigger" type="button" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
                  style={{ width: "18px", height: "18px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", fontSize: "0.9rem", lineHeight: 1, flexShrink: 0 }}
                  title={t("editor.richText.video.remove")}>×</button>
              )}
            </>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}

export const VideoEmbed = TipTapNode.create({
  name: "videoEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      url:     { default: "" },
      startAt: { default: 0,        parseHTML: el => parseInt(el.getAttribute("data-video-start") ?? "0") || 0 },
      width:   { default: null,     parseHTML: el => el.getAttribute("data-video-width") || null },
      align:   { default: "center", parseHTML: el => el.getAttribute("data-video-align") || "center" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-video-embed]", getAttrs: (el) => ({
      url:     (el as Element).getAttribute("data-video-embed") ?? "",
      startAt: parseInt((el as Element).getAttribute("data-video-start") ?? "0") || 0,
      width:   (el as Element).getAttribute("data-video-width") || null,
      align:   (el as Element).getAttribute("data-video-align") || "center",
    }) }];
  },

  renderHTML({ node }) {
    const attrs: Record<string, string> = { "data-video-embed": node.attrs.url };
    if (node.attrs.startAt > 0) attrs["data-video-start"] = String(node.attrs.startAt);
    if (node.attrs.width)       attrs["data-video-width"] = node.attrs.width;
    if (node.attrs.align && node.attrs.align !== "center") attrs["data-video-align"] = node.attrs.align;
    return ["div", attrs];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          const { url, startAt, width, align } = node.attrs as { url: string; startAt: number; width: string | null; align: string };
          let marker = `[video:${url}`; // i18n-ignore: markdown serialization
          if (startAt > 0)                      marker += `|start:${startAt}`;
          if (width)                             marker += `|width:${width}`;
          if (align && align !== "center")       marker += `|align:${align}`;
          marker += "]";
          state.write(marker);
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const match = text.match(/^\[video:([^\]]+)\]$/);
              if (!match) return;
              const raw = match[1];
              const url = raw.split("|")[0];
              const startMatch = raw.match(/\|start:(\d+)/);
              const widthMatch = raw.match(/\|width:([^|]+)/);
              const alignMatch = raw.match(/\|align:(left|center|right)/);
              const div = document.createElement("div");
              div.setAttribute("data-video-embed", url);
              if (startMatch) div.setAttribute("data-video-start", startMatch[1]);
              if (widthMatch) div.setAttribute("data-video-width", widthMatch[1].trim());
              if (alignMatch) div.setAttribute("data-video-align", alignMatch[1]);
              p.parentNode?.replaceChild(div, p);
            });
          },
        },
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      ArrowDown: ({ editor }) => {
        const { selection, doc } = editor.state;
        const node = doc.nodeAt(selection.from);
        if (node?.type.name !== "videoEmbed") return false;
        const end = selection.from + node.nodeSize;
        if (end >= doc.content.size) {
          editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
          return true;
        }
        editor.commands.setTextSelection(end + 1);
        return true;
      },
      Enter: ({ editor }) => {
        const { selection, doc } = editor.state;
        const node = doc.nodeAt(selection.from);
        if (node?.type.name !== "videoEmbed") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(VideoNodeView);
  },
});
