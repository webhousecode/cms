import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState } from "react";
import { useT } from "../context";
import { DragHandle, useConfirmDelete } from "../ui/shared";
import { Shapes } from "lucide-react";

/* ─── SvgEmbed — inline SVG with optional caption ─────────────
 *
 * Stores a slug referencing a file under public/uploads/<slug>.svg (by
 * default). Markdown form: `{{svg:slug}}` or `{{svg:slug|caption text}}`.
 * Build-time expander inlines the SVG content wrapped in <figure>, so the
 * output is CSS-stylable (unlike <img src=…svg>). Editor preview uses an
 * <img> tag for simplicity.
 */
function SvgNodeView({ node, selected, updateAttributes, deleteNode }: NodeViewProps) {
  const t = useT();
  const { slug, src, caption } = node.attrs as { slug: string; src: string; caption: string };
  const del = useConfirmDelete(deleteNode);
  const [captionDraft, setCaptionDraft] = useState(caption ?? "");

  useEffect(() => { setCaptionDraft(caption ?? ""); }, [caption]);

  function commitCaption() {
    if (captionDraft !== caption) updateAttributes({ caption: captionDraft });
  }

  return (
    <NodeViewWrapper draggable style={{ margin: "0.75rem 0", position: "relative" }}>
      <DragHandle />
      <figure
        style={{
          margin: 0,
          padding: "0.75rem",
          borderRadius: 8,
          border: selected ? "2px solid var(--primary)" : "1px solid var(--border)",
          background: "var(--card)",
          textAlign: "center",
        }}
      >
        {src ? (
          <img
            src={src}
            alt={caption || slug}
            style={{ maxWidth: "100%", height: "auto", display: "block", margin: "0 auto" }}
          />
        ) : (
          <div style={{
            padding: "2rem",
            border: "1px dashed var(--border)",
            borderRadius: 6,
            color: "var(--muted-foreground)",
            fontSize: "0.8rem",
          }}>
            <Shapes style={{ width: 24, height: 24, opacity: 0.4, marginBottom: "0.5rem" }} />
            <div>{t("editor.richText.svg.prefix")} <code>{slug || "(no slug)"}</code></div>
          </div>
        )}
        <input
          data-testid="svg-caption-input"
          type="text"
          value={captionDraft}
          onChange={(e) => setCaptionDraft(e.target.value)}
          onBlur={commitCaption}
          placeholder={t("editor.richText.svg.caption")}
          style={{
            width: "100%",
            marginTop: "0.5rem",
            padding: "0.25rem 0.5rem",
            border: "none",
            borderBottom: "1px solid var(--border)",
            background: "transparent",
            fontSize: "0.78rem",
            color: "var(--muted-foreground)",
            textAlign: "center",
            outline: "none",
            fontStyle: "italic",
          }}
        />
        <div style={{
          position: "absolute", top: 6, right: 6,
          display: "flex", alignItems: "center", gap: "0.2rem",
        }}>
          <span style={{ fontSize: "0.6rem", color: "var(--muted-foreground)", fontFamily: "monospace" }}>
            {slug}
          </span>
          {del.confirming ? (
            <>
              <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
              <button data-testid="svg-delete-confirm" type="button" onClick={del.confirm}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
              <button data-testid="svg-delete-cancel" type="button" onClick={del.cancel}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
            </>
          ) : (
            <button data-testid="svg-delete-trigger" type="button" onClick={del.request}
              style={{ background: "transparent", border: "none", cursor: "pointer", color: "var(--muted-foreground)", padding: "0 2px", fontSize: "0.7rem", lineHeight: 1 }}>×</button>
          )}
        </div>
      </figure>
    </NodeViewWrapper>
  );
}

export const SvgEmbed = TipTapNode.create({
  name: "svgEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      slug: { default: "" },
      src: { default: "" },
      caption: { default: "" },
    };
  },

  parseHTML() {
    return [
      { tag: "cms-svg[data-slug]", getAttrs: (el) => ({
        slug: (el as Element).getAttribute("data-slug") ?? "",
        src: (el as Element).getAttribute("data-src") ?? "",
        caption: (el as Element).getAttribute("data-caption") ?? "",
      }) },
    ];
  },

  renderHTML({ node }) {
    return ["cms-svg", {
      "data-slug": node.attrs.slug,
      "data-src": node.attrs.src || undefined,
      "data-caption": node.attrs.caption || undefined,
    }];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          const slug = String(node.attrs.slug ?? "");
          const caption = String(node.attrs.caption ?? "").trim();
          state.write(caption ? `{{svg:${slug}|${caption}}}` : `{{svg:${slug}}}`);
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const m = text.match(/^\{\{svg:([\w-]+)(?:\|(.*))?\}\}$/);
              if (!m) return;
              const el = document.createElement("cms-svg");
              el.setAttribute("data-slug", m[1]);
              if (m[2]) el.setAttribute("data-caption", m[2]);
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
        if (node?.type.name !== "svgEmbed") return false;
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
        if (node?.type.name !== "svgEmbed") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(SvgNodeView);
  },
});
