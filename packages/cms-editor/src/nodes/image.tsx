import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import TipTapImage from "@tiptap/extension-image";
import { useRef } from "react";
import { useT } from "../context";
import { DragHandle, useConfirmDelete } from "../ui/shared";

/* ─── Resizable Image NodeView ─────────────────────────────────── */
function ImageNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const { src, alt, width, align } = node.attrs as {
    src: string; alt: string | null; width: string | null; align: "left" | "center" | "right" | null;
  };
  const imgRef = useRef<HTMLImageElement>(null);
  const startX = useRef(0);
  const startWidth = useRef(0);
  const del = useConfirmDelete(deleteNode);

  const handleResizeMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    startX.current = e.clientX;
    const origWidth = imgRef.current?.offsetWidth ?? 300;
    startWidth.current = origWidth;
    const onMouseMove = (ev: MouseEvent) => {
      const newWidth = Math.max(80, startWidth.current + (ev.clientX - startX.current));
      updateAttributes({ width: `${Math.round(newWidth)}px` });
    };
    const onMouseUp = () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keydown", onEsc);
    };
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        updateAttributes({ width: origWidth ? `${origWidth}px` : null });
        onMouseUp();
      }
    };
    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keydown", onEsc);
  };

  const currentAlign = align ?? "center";
  // Width is only set when user explicitly resizes via the drag handle.
  // Alignment never changes the displayed size in the editor.
  const effectiveWidth = width ?? "100%";

  const wrapperStyle: React.CSSProperties = currentAlign === "left"
    ? { float: "left", margin: "0.5rem 1.25rem 0.5rem 0" }
    : currentAlign === "right"
    ? { float: "right", margin: "0.5rem 0 0.5rem 1.25rem" }
    : { display: "flex", justifyContent: "center", margin: "0.5rem 0", clear: "both" };

  return (
    <NodeViewWrapper draggable style={{ ...wrapperStyle, position: "relative" }}>
      <DragHandle />
      <div style={{ position: "relative", display: "inline-block", maxWidth: "100%", borderRadius: "8px", overflow: "hidden", border: selected ? "2px solid var(--primary)" : "1px solid transparent" }}>
        <img
          ref={imgRef}
          src={src}
          alt={alt ?? ""}
          draggable={false}
          style={{
            width: effectiveWidth,
            maxWidth: "100%",
            display: "block",
          }}
        />
        {/* Footer bar — delete (matches Video/Interactive pattern) */}
        {selected && (
          <div style={{ display: "flex", alignItems: "center", gap: "4px", padding: "0.15rem 0.375rem", backgroundColor: "var(--muted)", borderTop: "1px solid var(--border)" }}>
            <span style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", padding: "0 4px", opacity: 0.6, flex: 1 }}>{t("editor.richText.image.label")}</span>
            {del.confirming ? (
              <>
                <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
                <button data-testid="image-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }}
                  style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
                <button data-testid="image-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }}
                  style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
              </>
            ) : (
              <button data-testid="image-delete-trigger" type="button" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
                style={{ width: "18px", height: "18px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", fontSize: "0.9rem", lineHeight: 1, flexShrink: 0 }}
                title={t("editor.richText.image.remove")}>×</button>
            )}
          </div>
        )}
        {selected && (
          <div
            data-testid="image-resize-handle"
            title={t("editor.richText.dragToResize")}
            onMouseDown={handleResizeMouseDown}
            style={{
              position: "absolute", bottom: selected ? "28px" : "4px", right: "4px",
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

/* ─── ResizableImage extension ──────────────────────────────────── */
export const ResizableImage = TipTapImage.extend({
  draggable: true,

  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: el => (el as HTMLImageElement).style.width || (el as HTMLImageElement).getAttribute("width") || null,
        renderHTML: attrs => attrs.width ? { style: `width: ${attrs.width}`, width: attrs.width } : {},
      },
      align: {
        default: "center",
        parseHTML: el => (el as HTMLElement).getAttribute("data-align") ?? (el as HTMLElement).getAttribute("data-float") ?? "center",
        renderHTML: attrs => ({ "data-align": attrs.align ?? "center" }),
      },
    };
  },
  addStorage() {
    return {
      markdown: {
        // Serialize align + width into the markdown title field:
        // ![alt](url "float:left|width:300px")
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void; esc: (s: string) => string }, node: { attrs: Record<string, string> }) {
          const { src, alt, align, width } = node.attrs;
          let title = "";
          if (align === "left" || align === "right") {
            title = `float:${align}`;
            if (width) title += `|width:${width}`;
          } else if (width) {
            title = `width:${width}`;
          }
          const titleStr = title ? ` "${title}"` : "";
          state.write(`![${state.esc(alt || "")}](${(src || "").replace(/[()]/g, "\\$&")}${titleStr})`);
          state.closeBlock(node);
        },
        parse: {
          // When loading from markdown, extract float/width from the image title attr
          // that markdown-it parsed and set them as data-align / style.width so parseHTML picks them up.
          updateDOM(dom: Element) {
            dom.querySelectorAll("img[title]").forEach((el) => {
              const img = el as HTMLImageElement;
              const title = img.getAttribute("title") ?? "";
              const floatMatch = title.match(/float:(left|right)/);
              const widthMatch = title.match(/width:([^|]+)/);
              if (floatMatch) img.setAttribute("data-align", floatMatch[1]);
              if (widthMatch) img.style.width = widthMatch[1].trim();
            });
          },
        },
      },
    };
  },
  addNodeView() {
    return ReactNodeViewRenderer(ImageNodeView);
  },
});
