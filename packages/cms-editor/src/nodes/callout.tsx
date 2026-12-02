import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useT } from "../context";
import { DragHandle, useConfirmDelete } from "../ui/shared";

type CalloutVariant = "info" | "warning" | "tip";

const CALLOUT_STYLES: Record<CalloutVariant, { border: string; bg: string; icon: string }> = {
  info:    { border: "#3b82f6", bg: "rgba(59,130,246,0.08)", icon: "ℹ️" },
  warning: { border: "var(--status-warning)", bg: "color-mix(in srgb, var(--status-warning) 8%, transparent)", icon: "⚠️" },
  tip:     { border: "#22c55e", bg: "rgba(34,197,94,0.08)",  icon: "💡" },
};

function CalloutNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const variant = (node.attrs.variant as CalloutVariant) || "info";
  const style = CALLOUT_STYLES[variant];
  const del = useConfirmDelete(deleteNode);

  const btnVariant = (v: CalloutVariant, label: string) => (
    <button
      data-testid={`callout-variant-${v}`}
      type="button"
      onMouseDown={(e) => { e.preventDefault(); updateAttributes({ variant: v }); }}
      style={{
        fontSize: "0.65rem", padding: "0.1rem 0.4rem", borderRadius: "3px",
        border: variant === v ? `1px solid ${CALLOUT_STYLES[v].border}` : "1px solid var(--border)",
        cursor: "pointer", lineHeight: 1.4,
        background: variant === v ? CALLOUT_STYLES[v].bg : "transparent",
        color: variant === v ? CALLOUT_STYLES[v].border : "var(--muted-foreground)",
        fontWeight: variant === v ? 600 : 400,
      }}
    >{label}</button>
  );

  const btnSm: React.CSSProperties = { fontSize: "0.7rem", padding: "0.15rem 0.4rem", borderRadius: "3px", border: "1px solid var(--border)", cursor: "pointer", background: "transparent", color: "var(--foreground)", lineHeight: 1 };

  return (
    <NodeViewWrapper draggable style={{ margin: "0.75rem 0", position: "relative" }}>
      <DragHandle />
      <div style={{
        borderLeft: `4px solid ${style.border}`,
        backgroundColor: style.bg,
        borderRadius: "0 8px 8px 0",
        padding: "0",
        outline: selected ? `2px solid var(--primary)` : "none",
        outlineOffset: "2px",
        transition: "outline 150ms",
      }}>
        {/* Variant selector bar */}
        <div contentEditable={false} style={{ display: "flex", alignItems: "center", gap: "4px", padding: "0.35rem 0.75rem", borderBottom: `1px solid color-mix(in srgb, ${style.border} 13%, transparent)`, userSelect: "none" }}>
          <span style={{ fontSize: "0.8rem", lineHeight: 1 }}>{style.icon}</span>
          <span style={{ fontSize: "0.65rem", color: style.border, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em", marginRight: "auto" }}>{variant}</span>
          {btnVariant("info", t("editor.richText.callout.info"))}
          {btnVariant("warning", t("editor.richText.callout.warning"))}
          {btnVariant("tip", t("editor.richText.callout.tip"))}
          {del.confirming ? (
            <>
              <span style={{ fontSize: "0.7rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
              <button data-testid="callout-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }} style={{ ...btnSm, background: "var(--destructive)", color: "#fff", border: "none", fontSize: "0.65rem" }}>{t("editor.richText.yes")}</button>
              <button data-testid="callout-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }} style={{ ...btnSm, fontSize: "0.65rem" }}>{t("editor.richText.no")}</button>
            </>
          ) : (
            <button data-testid="callout-delete-trigger" type="button" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
              style={{ width: "16px", height: "16px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", fontSize: "0.8rem", lineHeight: 1, flexShrink: 0 }}
              title={t("editor.richText.callout.remove")}>×</button>
          )}
        </div>
        {/* Editable content area */}
        <div data-node-view-content="" style={{ padding: "0.5rem 0.75rem 0.75rem" }} />
      </div>
    </NodeViewWrapper>
  );
}

export const Callout = TipTapNode.create({
  name: "callout",
  group: "block",
  content: "paragraph+",
  draggable: true,

  addAttributes() {
    return {
      variant: { default: "info", parseHTML: el => el.getAttribute("data-callout-variant") || "info" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]", getAttrs: (el) => ({
      variant: (el as Element).getAttribute("data-callout-variant") || "info",
    }) }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", { ...HTMLAttributes, "data-callout": "", "data-callout-variant": node.attrs.variant }, 0];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void; renderContent: (node: unknown) => void; out: string }, node: { attrs: Record<string, unknown>; content: { forEach: (cb: (child: unknown) => void) => void } }) {
          const variant = (node.attrs.variant as string || "info").toUpperCase();
          state.write(`> [!${variant}]`);
          state.write("\n");
          // Serialize child paragraphs as "> content"
          node.content.forEach((child: unknown) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const c = child as any;
            if (c.type?.name === "paragraph") {
              let text = "";
              if (c.content) {
                c.content.forEach((inline: { text?: string; type?: { name: string }; marks?: { type: { name: string }; attrs?: Record<string, string> }[] }) => {
                  let t = inline.text ?? "";
                  if (inline.marks) {
                    for (const mark of inline.marks) {
                      if (mark.type.name === "bold") t = `**${t}**`;
                      else if (mark.type.name === "italic") t = `*${t}*`;
                      else if (mark.type.name === "code") t = `\`${t}\``;
                      else if (mark.type.name === "link") t = `[${t}](${mark.attrs?.href ?? ""})`;
                    }
                  }
                  text += t;
                });
              }
              state.write(`> ${text}`);
              state.write("\n");
            }
          });
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            // Convert GitHub-style alerts: > [!INFO] / > [!WARNING] / > [!TIP]
            dom.querySelectorAll("blockquote").forEach((bq) => {
              const firstP = bq.querySelector("p");
              if (!firstP) return;
              const text = firstP.textContent ?? "";
              const match = text.match(/^\[!(INFO|WARNING|TIP)\]\s*/i);
              if (!match) return;
              const variant = (match[1] ?? "info").toLowerCase();
              // Remove the marker text from the first paragraph. Cut it out of the FIRST TEXT NODE
              // only: assigning `firstP.textContent` (the old code) wiped every inline element in the
              // paragraph, so **bold**, *italic*, `code` and links in a callout's first paragraph were
              // lost on load (F213.2 round-trip test, 2 Dec 2026).
              const lead = firstP.firstChild;
              if (lead && lead.nodeType === 3 && match[0].length <= (lead.textContent ?? "").length && (lead.textContent ?? "").startsWith(match[0])) {
                lead.textContent = (lead.textContent ?? "").slice(match[0].length);
                if (!lead.textContent) lead.remove();
              } else {
                firstP.textContent = text.slice(match[0].length);
              }
              if (!firstP.textContent?.trim() && !firstP.querySelector("*")) {
                // If marker was the only content in this p, remove it
                firstP.remove();
              }
              // Replace blockquote with callout div
              const div = document.createElement("div");
              div.setAttribute("data-callout", "");
              div.setAttribute("data-callout-variant", variant);
              // Move remaining children
              while (bq.firstChild) div.appendChild(bq.firstChild);
              // Ensure at least one paragraph child
              if (!div.querySelector("p")) {
                const p = document.createElement("p");
                div.appendChild(p);
              }
              bq.parentNode?.replaceChild(div, bq);
            });
          },
        },
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },
});
