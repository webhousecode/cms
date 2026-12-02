import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useState } from "react";
import { useT } from "../context";
import { DragHandle, useConfirmDelete } from "../ui/shared";
import { Code2, ChevronDown } from "lucide-react";

/* ─── Snippet embed node + NodeView ─────────────────────────── */
function SnippetNodeView({ node, selected, deleteNode }: NodeViewProps) {
  const t = useT();
  const { slug, title, lang, code } = node.attrs as { slug: string; title: string; lang: string; code: string };
  const [expanded, setExpanded] = useState(false);
  const del = useConfirmDelete(deleteNode);

  return (
    <NodeViewWrapper draggable style={{ margin: "0.5rem 0", position: "relative" }}>
      <DragHandle />
      <div
        style={{
          borderRadius: 8,
          border: selected ? "2px solid var(--primary)" : "1px solid var(--border)",
          background: "var(--card)",
          overflow: "hidden",
        }}
      >
        <div
          data-testid="snippet-header"
          onClick={() => setExpanded(!expanded)}
          style={{
            padding: "0.5rem 0.75rem",
            display: "flex",
            alignItems: "center",
            gap: "0.5rem",
            cursor: "pointer",
            fontSize: "0.78rem",
          }}
        >
          <Code2 style={{ width: 14, height: 14, color: "var(--brand)", flexShrink: 0 }} />
          <span style={{ fontWeight: 500, color: "var(--foreground)" }}>{title || slug}</span>
          {lang && (
            <span style={{
              fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: 3,
              background: "color-mix(in srgb, var(--brand) 12%, transparent)", color: "var(--brand)", fontWeight: 600,
            }}>{lang}</span>
          )}
          <span style={{ flex: 1 }} />
          <ChevronDown style={{
            width: 12, height: 12, color: "var(--muted-foreground)",
            transition: "transform 0.15s",
            transform: expanded ? "rotate(180deg)" : "",
          }} />
          {del.confirming ? (
            <span style={{ display: "flex", alignItems: "center", gap: "0.2rem" }}>
              <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
              <button data-testid="snippet-delete-confirm" type="button" onClick={(e) => { e.stopPropagation(); del.confirm(); }}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
              <button data-testid="snippet-delete-cancel" type="button" onClick={(e) => { e.stopPropagation(); del.cancel(); }}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
            </span>
          ) : (
            <button data-testid="snippet-delete-trigger" type="button" onClick={(e) => { e.stopPropagation(); del.request(); }}
              style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--muted-foreground)", padding: "0 2px", fontSize: "0.7rem", lineHeight: 1 }}>×</button>
          )}
        </div>
        {expanded && code && (
          <pre style={{
            margin: 0, padding: "0.6rem 0.75rem", fontSize: "0.72rem",
            background: "var(--background)", borderTop: "1px solid var(--border)",
            overflow: "auto", maxHeight: 300, fontFamily: "monospace",
            color: "var(--foreground)", lineHeight: 1.5,
          }}><code>{code}</code></pre>
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const SnippetEmbed = TipTapNode.create({
  name: "snippetEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      slug: { default: "" },
      title: { default: "" },
      lang: { default: "" },
      code: { default: "" },
    };
  },

  parseHTML() {
    return [
      { tag: "cms-snippet[data-slug]", getAttrs: (el) => ({
        slug: (el as Element).getAttribute("data-slug") ?? "",
        title: (el as Element).getAttribute("data-title") ?? "",
        lang: (el as Element).getAttribute("data-lang") ?? "",
        code: (el as Element).getAttribute("data-code") ?? "",
      }) },
    ];
  },

  renderHTML({ node }) {
    return ["cms-snippet", {
      "data-slug": node.attrs.slug,
      "data-title": node.attrs.title || undefined,
      "data-lang": node.attrs.lang || undefined,
      "data-code": node.attrs.code || undefined,
    }];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          state.write(`{{snippet:${node.attrs.slug}}}`);
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const m = text.match(/^\{\{snippet:([a-z0-9-]+)\}\}$/);
              if (!m) return;
              const el = document.createElement("cms-snippet");
              el.setAttribute("data-slug", m[1]);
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
        if (node?.type.name !== "snippetEmbed") return false;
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
        if (node?.type.name !== "snippetEmbed") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(SnippetNodeView);
  },
});
