import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useT } from "../context";
import { DragHandle, useConfirmDelete } from "../ui/shared";

/* ─── Block Marker node + NodeView ──────────────────────────── */
function BlockMarkerView({ node, deleteNode, editor, getPos }: NodeViewProps) {
  const t = useT();
  const { slug, label } = node.attrs as { slug: string; label: string };
  const del = useConfirmDelete(deleteNode);

  const handleDoubleClick = () => {
    const pos = typeof getPos === "function" ? getPos() : null;
    if (pos !== null) {
      (editor.storage as any).blockMarker?.openPicker?.(pos);
    }
  };

  const btnSm: React.CSSProperties = {
    fontSize: "0.7rem", padding: "0.15rem 0.4rem", borderRadius: "3px",
    border: "1px solid var(--border)", cursor: "pointer", background: "transparent",
    color: "var(--foreground)", lineHeight: 1,
  };

  return (
    <NodeViewWrapper draggable contentEditable={false} style={{ position: "relative" }}>
      <DragHandle />
      <div
        onDoubleClick={del.confirming ? undefined : handleDoubleClick}
        title={del.confirming ? undefined : t("editor.richText.block.doubleClickToChange")}
        style={{
          display: "inline-flex", alignItems: "center", gap: "0.5rem",
          margin: "0.75rem 0", padding: "0.5rem 0.875rem",
          borderRadius: "0.5rem", border: `1px solid ${del.confirming ? "var(--destructive)" : "var(--border)"}`,
          backgroundColor: "var(--card)", cursor: del.confirming ? "default" : "pointer", userSelect: "none",
          maxWidth: "100%", transition: "border-color 150ms",
        }}
        onMouseEnter={del.confirming ? undefined : e => (e.currentTarget as HTMLDivElement).style.borderColor = "var(--primary)"}
        onMouseLeave={del.confirming ? undefined : e => (e.currentTarget as HTMLDivElement).style.borderColor = "var(--border)"}
      >
        <span style={{ fontSize: "1rem", lineHeight: 1 }}>🧩</span>
        <span style={{ fontSize: "0.875rem", fontWeight: 500, color: del.confirming ? "var(--muted-foreground)" : "var(--foreground)" }}>
          {label || slug}
        </span>
        {!del.confirming && (
          <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "var(--muted-foreground)", opacity: 0.5 }}>
            {/* i18n-ignore: block shortcode syntax */}
            {`[block:${slug}]`}
          </span>
        )}
        {del.confirming ? (
          <>
            <span style={{ fontSize: "0.75rem", color: "var(--destructive)", fontWeight: 500 }}>{t("editor.richText.block.removeConfirm")}</span>
            <button data-testid="block-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }} style={{ ...btnSm, background: "var(--destructive)", color: "#fff", border: "none" }}>{t("editor.richText.confirm")}</button>
            <button data-testid="block-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }} style={btnSm}>{t("editor.richText.cancel")}</button>
          </>
        ) : (
          <button
            data-testid="block-delete-trigger"
            type="button"
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
            style={{
              marginLeft: "0.25rem", width: "18px", height: "18px", borderRadius: "50%",
              border: "none", background: "transparent", cursor: "pointer",
              display: "flex", alignItems: "center", justifyContent: "center",
              color: "var(--muted-foreground)", fontSize: "0.9rem", lineHeight: 1,
            }}
            title={t("editor.richText.block.remove")}
          >×</button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const BlockMarker = TipTapNode.create({
  name: "blockMarker",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      slug: { default: "" },
      label: { default: "" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-block-marker]", getAttrs: (el) => ({
      slug: (el as Element).getAttribute("data-block-marker") ?? "",
      label: (el as Element).getAttribute("data-block-label") ?? "",
    }) }];
  },

  renderHTML({ node }) {
    return ["div", { "data-block-marker": node.attrs.slug, "data-block-label": node.attrs.label }];
  },

  addStorage() {
    return {
      // Set by RichTextEditor to allow NodeView to open the picker in replace mode
      openPicker: null as ((pos: number) => void) | null,
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, string> }) {
          state.write(`[block:${node.attrs.slug}]`); // i18n-ignore: markdown serialization
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            // Convert <p>[block:slug]</p> paragraphs to <div data-block-marker="slug">
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const match = text.match(/^\[block:([^\]]+)\]$/);
              if (match) {
                const div = document.createElement("div");
                div.setAttribute("data-block-marker", match[1]);
                p.parentNode?.replaceChild(div, p);
              }
            });
          },
        },
      },
    };
  },

  addKeyboardShortcuts() {
    return {
      // Arrow down or Enter when block is selected → insert paragraph below and move cursor there
      ArrowDown: ({ editor }) => {
        const { selection, doc } = editor.state;
        const node = doc.nodeAt(selection.from);
        if (node?.type.name !== "blockMarker") return false;
        const end = selection.from + node.nodeSize;
        // If nothing follows, insert paragraph and move cursor there
        if (end >= doc.content.size) {
          editor.chain()
            .insertContentAt(end, { type: "paragraph" })
            .setTextSelection(end + 1)
            .run();
          return true;
        }
        editor.commands.setTextSelection(end + 1);
        return true;
      },
      Enter: ({ editor }) => {
        const { selection, doc } = editor.state;
        const node = doc.nodeAt(selection.from);
        if (node?.type.name !== "blockMarker") return false;
        const end = selection.from + node.nodeSize;
        editor.chain()
          .insertContentAt(end, { type: "paragraph" })
          .setTextSelection(end + 1)
          .run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(BlockMarkerView);
  },
});
