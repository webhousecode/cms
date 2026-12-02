import { Node as TipTapNode } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEffect, useState, useRef } from "react";
import { useEditorProviders, useNotify, useT } from "../context";
import { requireProvider } from "../providers";
import { DragHandle, useConfirmDelete } from "../ui/shared";
import { IconAttachment, IconFile, IconDownload } from "../icons";

/* ─── File attachment node + NodeView ──────────────────────── */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FileNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const providers = useEditorProviders();
  const notify = useNotify();
  const { src, filename, size } = node.attrs as {
    src: string; filename: string; size: string;
  };
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [mediaBrowserOpen, setMediaBrowserOpen] = useState(false);
  const [mediaItems, setMediaItems] = useState<Array<{ name: string; url: string; isImage: boolean; mediaType?: string; size: number }>>([]);
  const [mediaLoading, setMediaLoading] = useState(false);
  const [mediaSearch, setMediaSearch] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const del = useConfirmDelete(deleteNode);

  useEffect(() => {
    if (!mediaBrowserOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setMediaBrowserOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [mediaBrowserOpen]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const { url } = await requireProvider(providers, "media").upload(file, { folder: "files" });
      updateAttributes({ src: url, filename: file.name, size: formatFileSize(file.size) });
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      setUploading(false);
    }
  };

  const openMediaBrowser = () => {
    setMediaBrowserOpen(true);
    setMediaLoading(true);
    setMediaSearch("");
    Promise.resolve()
      .then(() => requireProvider(providers, "media").list())
      .then((items) => {
        setMediaItems(items);
      })
      .catch((e) => {
        setMediaItems([]);
        notify.error(e instanceof Error ? e.message : String(e));
      })
      .finally(() => setMediaLoading(false));
  };

  const mediaBrowserModal = mediaBrowserOpen && (
    <div
      data-testid="file-media-browser-modal"
      style={{
        position: "fixed", inset: 0, zIndex: 100,
        display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(0,0,0,0.5)",
      }}
      onClick={(e) => { if (e.target === e.currentTarget) setMediaBrowserOpen(false); }}
    >
      <div style={{
        background: "var(--popover)", border: "1px solid var(--border)",
        borderRadius: "12px", boxShadow: "0 8px 40px rgba(0,0,0,0.4)",
        width: "min(640px, 90vw)", maxHeight: "70vh",
        display: "flex", flexDirection: "column", overflow: "hidden",
      }}>
        {/* Modal header */}
        <div style={{
          display: "flex", alignItems: "center", justifyContent: "space-between",
          padding: "0.75rem 1rem", borderBottom: "1px solid var(--border)",
        }}>
          <span style={{ fontWeight: 500, fontSize: "0.9rem", display: "flex", alignItems: "center", gap: "0.4rem" }}>
            <IconFile />
            {t("editor.richText.file.mediaLibrary")}
          </span>
          <button
            data-testid="file-media-browser-close"
            type="button"
            onClick={() => setMediaBrowserOpen(false)}
            style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted-foreground)", padding: "0.25rem", fontSize: "1.1rem", lineHeight: 1 }}
          >
            ×
          </button>
        </div>
        {/* Search */}
        <div style={{ padding: "0.5rem 0.75rem", borderBottom: "1px solid var(--border)" }}>
          <input
            data-testid="file-media-search-input"
            type="text"
            value={mediaSearch}
            onChange={(e) => setMediaSearch(e.target.value)}
            placeholder={t("editor.richText.file.search")}
            autoFocus
            style={{
              width: "100%", padding: "0.35rem 0.5rem",
              borderRadius: "6px", border: "1px solid var(--border)",
              background: "var(--background)", color: "var(--foreground)",
              fontSize: "0.8rem", outline: "none",
            }}
          />
        </div>
        {/* Modal body */}
        <div style={{ overflowY: "auto", padding: "0.75rem" }}>
          {mediaLoading && (
            <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>
              {t("editor.richText.loadingMedia")}
            </div>
          )}
          {!mediaLoading && mediaItems.length === 0 && (
            <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>
              {t("editor.richText.file.noneInLibrary")}
            </div>
          )}
          {!mediaLoading && mediaItems.length > 0 && (() => {
            const filtered = mediaItems.filter((item) => !mediaSearch || item.name.toLowerCase().includes(mediaSearch.toLowerCase()));
            if (filtered.length === 0) return (
              <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>
                {t("editor.richText.file.noneMatch", { query: mediaSearch })}
              </div>
            );
            return (
              <div style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))",
                gap: "0.5rem",
              }}>
                {filtered.map((item) => (
                  <button
                    data-testid="file-media-item-button"
                    key={item.url}
                    type="button"
                    onClick={() => {
                      let storedUrl = item.url;
                      try { const u = new URL(item.url); storedUrl = u.pathname; } catch { /* already relative */ }
                      const sizeStr = item.size ? formatFileSize(item.size) : "";
                      updateAttributes({ src: storedUrl, filename: item.name, size: sizeStr });
                      setMediaBrowserOpen(false);
                    }}
                    style={{
                      background: "none",
                      border: "1px solid var(--border)",
                      borderRadius: "6px", cursor: "pointer",
                      padding: "0.25rem", display: "flex",
                      flexDirection: "column", alignItems: "center",
                      gap: "0.25rem", overflow: "hidden",
                    }}
                    className="hover:border-primary transition-colors"
                    title={item.name}
                  >
                    {item.isImage ? (
                      <img src={item.url} alt={item.name}
                        style={{ width: "100%", height: "80px", objectFit: "cover", borderRadius: "4px" }} />
                    ) : (
                      <div style={{
                        width: "100%", height: "80px", display: "flex",
                        flexDirection: "column", alignItems: "center", justifyContent: "center",
                        gap: "0.25rem", color: "var(--muted-foreground)", borderRadius: "4px",
                        background: "var(--muted)",
                      }}>
                        <IconFile />
                        <span style={{ fontSize: "0.55rem", textTransform: "uppercase", fontWeight: 600, opacity: 0.7 }}>
                          {item.mediaType ?? item.name.split(".").pop() ?? "file"}
                        </span>
                      </div>
                    )}
                    <span style={{
                      fontSize: "0.6rem", color: "var(--muted-foreground)",
                      overflow: "hidden", textOverflow: "ellipsis",
                      whiteSpace: "nowrap", width: "100%", textAlign: "center",
                    }}>
                      {item.name}
                    </span>
                    {item.size > 0 && (
                      <span style={{ fontSize: "0.5rem", color: "var(--muted-foreground)", opacity: 0.7 }}>
                        {formatFileSize(item.size)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );

  if (!src) {
    const btnStyle: React.CSSProperties = {
      display: "inline-flex", alignItems: "center", gap: "0.35rem",
      padding: "0.5rem 0.85rem", borderRadius: "6px",
      border: "1px solid var(--border)", background: "var(--card)",
      cursor: "pointer", fontSize: "0.8rem", color: "var(--muted-foreground)",
      transition: "border-color 150ms, color 150ms",
    };
    return (
      <NodeViewWrapper draggable contentEditable={false} style={{ margin: "0.75rem 0", position: "relative" }}>
        <DragHandle />
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => { e.preventDefault(); setDragOver(false); const f = e.dataTransfer.files?.[0]; if (f) handleUpload(f); }}
          style={{
            width: "100%", maxWidth: "400px", padding: "1.5rem", textAlign: "center",
            borderRadius: "8px", border: `2px dashed ${dragOver ? "var(--primary)" : "var(--border)"}`,
            backgroundColor: dragOver ? "rgba(255,255,255,0.04)" : "var(--card)",
            color: "var(--muted-foreground)", fontSize: "0.875rem",
            transition: "border-color 150ms, background 150ms",
            display: "flex", flexDirection: "column", alignItems: "center", gap: "0.75rem",
          }}
        >
          {uploading ? t("editor.richText.uploadingDots") : (
            <>
              <span style={{ fontSize: "0.8rem" }}>{t("editor.richText.file.dropOr")}</span>
              <div style={{ display: "flex", gap: "0.5rem" }}>
                <button data-testid="file-upload-button" type="button" onClick={(e) => { e.stopPropagation(); fileRef.current?.click(); }}
                  style={btnStyle} className="hover:border-primary hover:text-primary">
                  <IconAttachment /> {t("editor.richText.uploadFile")}
                </button>
                <button data-testid="file-browse-media-button" type="button" onClick={(e) => { e.stopPropagation(); openMediaBrowser(); }}
                  style={btnStyle} className="hover:border-primary hover:text-primary">
                  <IconFile /> {t("editor.richText.browseMedia")}
                </button>
              </div>
            </>
          )}
          <input data-testid="file-input" ref={fileRef} type="file" accept="*" style={{ display: "none" }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(f); e.target.value = ""; }} />
        </div>
        {mediaBrowserModal}
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper draggable contentEditable={false} style={{ margin: "0.25rem 0", position: "relative" }}>
      <DragHandle />
      <div style={{
        display: "inline-flex", flexDirection: "column", borderRadius: "8px",
        border: selected ? "2px solid var(--primary)" : "1px solid var(--border)",
        backgroundColor: "var(--card)", maxWidth: "100%", overflow: "hidden",
        transition: "border-color 150ms",
      }}>
        {/* File info area */}
        <div style={{
          display: "flex", alignItems: "center", gap: "0.75rem",
          padding: "0.625rem 0.875rem",
        }}>
          <span style={{ color: "var(--muted-foreground)", flexShrink: 0 }}><IconFile /></span>
          <div style={{ flex: 1, minWidth: 0, overflow: "hidden" }}>
            <p style={{ fontSize: "0.85rem", fontWeight: 500, color: "var(--foreground)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", margin: 0 }}>{filename}</p>
            {size && <p style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", margin: 0 }}>{size}</p>}
          </div>
        </div>
        {/* Footer bar — download + delete (matches Image/Video/Int pattern) */}
        <div style={{ display: "flex", alignItems: "center", gap: "4px", padding: "0.15rem 0.375rem", borderTop: "1px solid var(--border)", backgroundColor: "var(--muted)" }}>
          <span style={{ fontSize: "0.65rem", color: "var(--muted-foreground)", padding: "0 4px", opacity: 0.6, flex: 1 }}>{t("editor.richText.file.label")}</span>
          <a data-testid="file-download-link" href={src} download={filename} target="_blank" rel="noopener noreferrer"
            onMouseDown={(e) => e.stopPropagation()}
            style={{ width: "18px", height: "18px", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", flexShrink: 0 }}
            title={t("editor.richText.file.download")}>
            <IconDownload />
          </a>
          {del.confirming ? (
            <>
              <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
              <button data-testid="file-delete-confirm" type="button" onMouseDown={(e) => { e.preventDefault(); del.confirm(); }}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
              <button data-testid="file-delete-cancel" type="button" onMouseDown={(e) => { e.preventDefault(); del.cancel(); }}
                style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
            </>
          ) : (
            <button data-testid="file-delete-trigger" type="button" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); del.request(); }}
              style={{ width: "18px", height: "18px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--muted-foreground)", fontSize: "0.9rem", lineHeight: 1, flexShrink: 0 }}
              title={t("editor.richText.file.remove")}>×</button>
          )}
        </div>
      </div>
    </NodeViewWrapper>
  );
}

export const FileAttachment = TipTapNode.create({
  name: "fileAttachment",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      src:      { default: "" },
      filename: { default: "" },
      size:     { default: "" },
    };
  },

  parseHTML() {
    return [
      { tag: "cms-file[data-src]", getAttrs: (el) => ({
        src:      (el as Element).getAttribute("data-src") ?? "",
        filename: (el as Element).getAttribute("data-name") ?? "",
        size:     (el as Element).getAttribute("data-size") ?? "",
      }) },
      // Legacy fallback
      { tag: "div[data-file-attachment]", getAttrs: (el) => ({
        src:      (el as Element).getAttribute("data-file-attachment") ?? "",
        filename: (el as Element).getAttribute("data-file-name") ?? "",
        size:     (el as Element).getAttribute("data-file-size") ?? "",
      }) },
    ];
  },

  renderHTML({ node }) {
    return ["cms-file", {
      "data-src": node.attrs.src,
      "data-name": node.attrs.filename || undefined,
      "data-size": node.attrs.size || undefined,
    }];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          const { src, filename } = node.attrs as { src: string; filename: string };
          const { size } = node.attrs as { size: number };
          state.write(`!!FILE[${src}|${filename}|${size || 0}]`);
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            // Convert <p>!!FILE[src|filename|size]</p> → <cms-file>
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const m = text.match(/^!!FILE\[([^|]+)\|([^|]*)\|?(.*?)\]$/);
              if (!m) return;
              const el = document.createElement("cms-file");
              el.setAttribute("data-src", m[1]);
              el.setAttribute("data-name", m[2] || "");
              el.setAttribute("data-size", m[3] || "0");
              p.parentNode?.replaceChild(el, p);
            });
            // Also handle legacy <!-- file:... --> comments
            const cWalker = document.createTreeWalker(dom, NodeFilter.SHOW_COMMENT);
            const comments: Comment[] = [];
            while (cWalker.nextNode()) comments.push(cWalker.currentNode as Comment);
            for (const c of comments) {
              const m = c.textContent?.trim().match(/^file:([^|]+)\|([^|]*)\|?(.*)$/);
              if (m) {
                const el = document.createElement("cms-file");
                el.setAttribute("data-src", m[1]);
                el.setAttribute("data-name", m[2] || "");
                el.setAttribute("data-size", m[3] || "0");
                c.parentNode?.replaceChild(el, c);
              }
            }
            // Also handle legacy <a download> tags
            dom.querySelectorAll("a[download]").forEach((a) => {
              const src = a.getAttribute("href") ?? "";
              const filename = a.textContent ?? "";
              const el = document.createElement("cms-file");
              el.setAttribute("data-src", src);
              el.setAttribute("data-name", filename);
              a.parentNode?.replaceChild(el, a);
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
        if (node?.type.name !== "fileAttachment") return false;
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
        if (node?.type.name !== "fileAttachment") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(FileNodeView);
  },
});
