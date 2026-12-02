import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useRef } from "react";
import { useEditorProviders, useT } from "../context";
import { DragHandle, useConfirmDelete } from "../ui/shared";

/* ─── Interactive embed node + NodeView ─────────────────────── */
function InteractiveNodeView({ node, deleteNode, updateAttributes, selected }: NodeViewProps) {
  const t = useT();
  const { interactiveId, title, align, width } = node.attrs as { interactiveId: string; title: string; align: string; width: string };
  const previewSrc = useEditorProviders().interactives?.previewUrl?.(interactiveId);
  const del = useConfirmDelete(deleteNode);
  const containerRef = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const startWidth = useRef(0);

  const startY = useRef(0);
  const startHeight = useRef(0);

  // Drag-to-resize width + height with ESC to cancel
  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    startX.current = e.clientX;
    startY.current = e.clientY;
    const origWidth = containerRef.current?.offsetWidth ?? 400;
    const origHeight = containerRef.current?.querySelector("iframe")?.parentElement?.offsetHeight ?? 300;
    startWidth.current = origWidth;
    startHeight.current = origHeight;
    const cleanup = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keydown", onEsc);
    };
    const onMouseMove = (ev: MouseEvent) => {
      const newWidth = Math.max(150, startWidth.current + (ev.clientX - startX.current));
      const newHeight = Math.max(100, startHeight.current + (ev.clientY - startY.current));
      updateAttributes({ width: `${Math.round(newWidth)}px`, height: `${Math.round(newHeight)}px` });
    };
    const onMouseUp = () => cleanup();
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        updateAttributes({ width: `${origWidth}px`, height: `${origHeight}px` });
        cleanup();
      }
    };
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keydown", onEsc);
  };

  const effectiveWidth = width || "100%";
  const currentAlign = align || "center";
  const wrapperStyle: React.CSSProperties = currentAlign === "left"
    ? { float: "left", width: effectiveWidth, margin: "0.75rem 1.5rem 0.75rem 0" }
    : currentAlign === "right"
    ? { float: "right", width: effectiveWidth, margin: "0.75rem 0 0.75rem 1.5rem" }
    : { display: "flex", justifyContent: "center", margin: "0.75rem 0", clear: "both" };

  if (!interactiveId) {
    return (
      <NodeViewWrapper draggable contentEditable={false} style={{ ...wrapperStyle, position: "relative" }}>
        <DragHandle />
        <div style={{
          width: "100%", maxWidth: "700px", padding: "2rem", textAlign: "center",
          borderRadius: "8px", border: "2px dashed var(--border)",
          backgroundColor: "var(--card)", color: "var(--muted-foreground)", fontSize: "0.875rem",
        }}>
          {t("editor.richText.interactive.select")}
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper draggable contentEditable={false} style={{ ...wrapperStyle, position: "relative" }}>
      <DragHandle />
      <div ref={containerRef} style={{
        width: (currentAlign === "left" || currentAlign === "right") ? "100%" : effectiveWidth, maxWidth: "700px", borderRadius: "8px",
        border: selected ? "2px solid var(--brand)" : "1px solid color-mix(in srgb, var(--brand) 33%, transparent)",
        backgroundColor: "var(--card)", overflow: "hidden", position: "relative",
        transition: "border-color 150ms",
      }}>
        <div style={{ borderRadius: "6px 6px 0 0", overflow: "hidden", height: node.attrs.height || "300px" }}>
          {previewSrc ? (
            <iframe
              src={previewSrc}
              style={{ width: "100%", height: "100%", border: "none" }}
              title={title || t("editor.richText.interactive.preview")}
            />
          ) : (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", fontSize: "0.75rem", color: "var(--muted-foreground)" }}>
              {title || t("editor.richText.interactive.preview")}
            </div>
          )}
        </div>
        {/* Footer bar — title + inline delete */}
        <div style={{ display: "flex", alignItems: "center", gap: "4px", padding: "0.2rem 0.375rem", borderTop: "1px solid var(--border)", backgroundColor: "var(--muted)", borderRadius: "0 0 6px 6px" }}>
          <span style={{ fontSize: "0.65rem", color: "var(--brand)", fontWeight: 600, padding: "0 4px", flexShrink: 0 }}>⚡</span>
          <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", padding: "0 4px", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {title || t("editor.richText.interactive.label")}
          </span>
          {del.confirming ? (
            <>
              <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
              <button data-testid="interactive-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
              <button data-testid="interactive-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
            </>
          ) : (
            <button data-testid="interactive-delete-trigger" type="button" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
              style={{ width: "18px", height: "18px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", fontSize: "0.9rem", lineHeight: 1, flexShrink: 0 }}
              title={t("editor.richText.interactive.remove")}>×</button>
          )}
        </div>
        {/* Resize knob (same as Image) */}
        {selected && (
          <div
            data-testid="interactive-resize-handle"
            title={t("editor.richText.dragToResize")}
            onMouseDown={handleResizeMouseDown}
            style={{
              position: "absolute", bottom: "28px", right: "4px",
              width: "16px", height: "16px", cursor: "se-resize", zIndex: 20,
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
      </div>
    </NodeViewWrapper>
  );
}

export const InteractiveEmbed = TipTapNode.create({
  name: "interactiveEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      interactiveId: { default: "" },
      title: { default: "" },
      align: { default: "" },
      width: { default: "" },
      height: { default: "" },
    };
  },

  parseHTML() {
    return [
      { tag: "cms-interactive[data-id]", getAttrs: (el) => ({
        interactiveId: (el as Element).getAttribute("data-id") ?? "",
        title: (el as Element).getAttribute("data-title") ?? "",
        align: (el as Element).getAttribute("data-align") ?? "",
        width: (el as Element).getAttribute("data-width") ?? "",
        height: (el as Element).getAttribute("data-height") ?? "",
      }) },
      // Legacy fallback for div-based format
      { tag: "div[data-interactive-embed]", getAttrs: (el) => ({
        interactiveId: (el as Element).getAttribute("data-interactive-embed") ?? "",
        title: (el as Element).getAttribute("data-interactive-title") ?? "",
        align: (el as Element).getAttribute("data-interactive-align") ?? "",
        width: (el as Element).getAttribute("data-interactive-width") ?? "",
        height: (el as Element).getAttribute("data-interactive-height") ?? "",
      }) },
    ];
  },

  renderHTML({ node }) {
    return ["cms-interactive", {
      "data-id": node.attrs.interactiveId,
      "data-title": node.attrs.title || undefined,
      "data-align": node.attrs.align || undefined,
      "data-width": node.attrs.width || undefined,
      "data-height": node.attrs.height || undefined,
    }];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          const parts = [node.attrs.interactiveId];
          if (node.attrs.title) parts.push(node.attrs.title);
          else parts.push('');
          if (node.attrs.align && node.attrs.align !== 'center') parts.push(`align:${node.attrs.align}`); // i18n-ignore: markdown serialization syntax for the !!INTERACTIVE token
          if (node.attrs.width) parts.push(`width:${node.attrs.width}`); // i18n-ignore: markdown serialization syntax for the !!INTERACTIVE token
          if (node.attrs.height) parts.push(`height:${node.attrs.height}`); // i18n-ignore: markdown serialization syntax for the !!INTERACTIVE token
          state.write(`!!INTERACTIVE[${parts.join('|')}]`);
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            // Convert <p>!!INTERACTIVE[id|title|width:x|height:y]</p> → <cms-interactive>
            // Uses custom element to avoid ProseMirror treating <div> as generic container
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const m = text.match(/^!!INTERACTIVE\[([^\]]+)\]$/);
              if (!m) return;
              const parts = m[1].split("|");
              const id = parts[0];
              let title = "";
              let align = "";
              let width = "";
              let height = "";
              for (let i = 1; i < parts.length; i++) {
                if (parts[i].startsWith("align:")) align = parts[i].slice(6);
                else if (parts[i].startsWith("width:")) width = parts[i].slice(6);
                else if (parts[i].startsWith("height:")) height = parts[i].slice(7);
                else if (!title) title = parts[i];
              }
              const el = document.createElement("cms-interactive");
              el.setAttribute("data-id", id);
              if (title) el.setAttribute("data-title", title);
              if (align) el.setAttribute("data-align", align);
              if (width) el.setAttribute("data-width", width);
              if (height) el.setAttribute("data-height", height);
              p.parentNode?.replaceChild(el, p);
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
        if (node?.type.name !== "interactiveEmbed") return false;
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
        if (node?.type.name !== "interactiveEmbed") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(InteractiveNodeView);
  },
});
