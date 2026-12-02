import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useState, useRef } from "react";
import { useEditorProviders, useNotify, useT } from "../context";
import { requireProvider } from "../providers";
import { DragHandle, useConfirmDelete } from "../ui/shared";

/* ─── Audio embed node + NodeView ───────────────────────────── */
function AudioNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const providers = useEditorProviders();
  const notify = useNotify();
  const { src, title, align } = node.attrs as {
    src: string; title: string; align: "left" | "center" | "right";
  };
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const del = useConfirmDelete(deleteNode);
  const currentAlign = align ?? "center";

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const { url } = await requireProvider(providers, "media").upload(file, { folder: "audio" });
      updateAttributes({ src: url, title: file.name });
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const wrapperJustify = currentAlign === "left" ? "flex-start" : currentAlign === "right" ? "flex-end" : "center";

  if (!src) {
    return (
      <NodeViewWrapper draggable contentEditable={false} style={{ display: "flex", justifyContent: wrapperJustify, margin: "0.75rem 0", position: "relative" }}>
        <DragHandle />
        <div
          data-testid="audio-upload-zone"
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) handleUpload(f); }}
          onClick={() => fileRef.current?.click()}
          style={{
            width: "100%", maxWidth: "500px", padding: "2rem", textAlign: "center",
            borderRadius: "8px", border: `2px dashed ${dragOver ? "var(--primary)" : "var(--border)"}`,
            backgroundColor: dragOver ? "rgba(255,255,255,0.04)" : "var(--card)",
            cursor: "pointer", color: "var(--muted-foreground)", fontSize: "0.875rem",
            transition: "border-color 150ms, background 150ms",
          }}
        >
          {uploading ? t("editor.richText.uploadingEllipsis") : t("editor.richText.audio.dropOrClick")}
          <input data-testid="audio-file-input" ref={fileRef} type="file" accept="audio/*" style={{ display: "none" }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f); e.target.value = ""; }} />
        </div>
      </NodeViewWrapper>
    );
  }

  const btnSm: React.CSSProperties = { fontSize: "0.7rem", padding: "0.15rem 0.4rem", borderRadius: "3px", border: "1px solid var(--border)", cursor: "pointer", background: "transparent", color: "var(--foreground)", lineHeight: 1 };

  return (
    <NodeViewWrapper draggable contentEditable={false} style={{ display: "flex", justifyContent: wrapperJustify, margin: "0.75rem 0", position: "relative" }}>
      <DragHandle />
      <div style={{
        width: "100%", maxWidth: "500px", borderRadius: "8px",
        border: del.confirming ? "2px solid var(--destructive)" : selected ? "2px solid var(--primary)" : "1px solid var(--border)",
        backgroundColor: "var(--card)", overflow: "hidden", position: "relative",
        transition: "border-color 150ms",
      }}>
        <div style={{ padding: "0.75rem 1rem" }}>
          <audio controls src={src} style={{ width: "100%", height: "36px" }} />
        </div>
        {del.confirming && (
          <div style={{
            position: "absolute", inset: 0, zIndex: 30, borderRadius: "6px",
            backgroundColor: "rgba(0,0,0,0.55)",
            display: "flex", alignItems: "center", justifyContent: "center", gap: "0.5rem",
          }}>
            <span style={{ fontSize: "0.8rem", color: "var(--destructive)", fontWeight: 600 }}>{t("editor.richText.audio.removeConfirm")}</span>
            <button data-testid="audio-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }} style={{ ...btnSm, background: "var(--destructive)", color: "#fff", border: "none" }}>{t("editor.richText.confirm")}</button>
            <button data-testid="audio-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }} style={btnSm}>{t("editor.richText.cancel")}</button>
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: "4px", padding: "0.2rem 0.375rem", borderTop: "1px solid var(--border)", backgroundColor: "var(--muted)", borderRadius: "0 0 6px 6px" }}>
          <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", padding: "0 4px", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {title || t("editor.richText.audio.label")}
          </span>
          <button data-testid="audio-delete-trigger" type="button" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
            style={{ width: "18px", height: "18px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", fontSize: "0.9rem", lineHeight: 1, flexShrink: 0 }}
            title={t("editor.richText.audio.remove")}>×</button>
        </div>
      </div>
    </NodeViewWrapper>
  );
}

export const AudioEmbed = TipTapNode.create({
  name: "audioEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src:   { default: "" },
      title: { default: "" },
      align: { default: "center", parseHTML: el => el.getAttribute("data-audio-align") || "center" },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-audio-embed]", getAttrs: (el) => ({
      src:   (el as Element).getAttribute("data-audio-embed") ?? "",
      title: (el as Element).getAttribute("data-audio-title") ?? "",
      align: (el as Element).getAttribute("data-audio-align") || "center",
    }) }];
  },

  renderHTML({ node }) {
    const attrs: Record<string, string> = { "data-audio-embed": node.attrs.src };
    if (node.attrs.title) attrs["data-audio-title"] = node.attrs.title;
    if (node.attrs.align && node.attrs.align !== "center") attrs["data-audio-align"] = node.attrs.align;
    return ["div", attrs];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          const { src } = node.attrs as { src: string };
          state.write(`<audio controls src="${src}"></audio>`); // i18n-ignore: markdown serialization
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            dom.querySelectorAll("audio[src]").forEach((audio) => {
              const src = audio.getAttribute("src") ?? "";
              const div = document.createElement("div");
              div.setAttribute("data-audio-embed", src);
              audio.parentNode?.replaceChild(div, audio);
            });
            // Also handle <p><audio ...></audio></p> wrapping
            dom.querySelectorAll("p").forEach((p) => {
              const audio = p.querySelector("audio[src]");
              if (audio && p.childNodes.length === 1) {
                const src = audio.getAttribute("src") ?? "";
                const div = document.createElement("div");
                div.setAttribute("data-audio-embed", src);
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
      ArrowDown: ({ editor }) => {
        const { selection, doc } = editor.state;
        const node = doc.nodeAt(selection.from);
        if (node?.type.name !== "audioEmbed") return false;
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
        if (node?.type.name !== "audioEmbed") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(AudioNodeView);
  },
});
