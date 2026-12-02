"use client";

import { memo } from "react";
import { useEditor, EditorContent, useEditorState, NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import { AIBubbleMenu } from "./ai-bubble-menu";
import { useCapabilities } from "@/hooks/use-capabilities";
import type { NodeViewProps } from "@tiptap/react";
import { Node as TipTapNode, Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "prosemirror-state";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import TipTapLink from "@tiptap/extension-link";
import TipTapImage from "@tiptap/extension-image";
import { Table, TableRow, TableCell, TableHeader } from "@tiptap/extension-table";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Color from "@tiptap/extension-color";
import { TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "tiptap-markdown";
import { useEffect, useState, useRef, useCallback } from "react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n-context";
import { sanitizeWordPasteHtml } from "@/lib/paste-sanitizer";
import {
  Tooltip, TooltipContent, TooltipProvider, TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  IconBold, IconItalic, IconStrikethrough, IconCode,
  IconBulletList, IconNumberedList, IconBlockquote,
  IconUndo, IconRedo, IconChevronDown, IconCheck,
  IconLink, IconTable, IconImage, IconBlocks,
  IconAlignLeft, IconAlignCenter, IconAlignRight, IconTrash, IconMaximize,
  IconHorizontalRule, IconVideo, IconAudio, IconAttachment, IconCallout,
  IconInteractive, IconFile, IconDownload,
  IconUnderline, IconSuperscript, IconSubscript, IconHighlight,
  IconZoomIn, IconZoomOut, IconProofread,
} from "./editor-icons";
import { Image as LucideImage, Zap, MessageSquareWarning, Code2, ChevronDown, Braces, Shapes, RemoveFormatting } from "lucide-react";
import { toast } from "sonner";
import { AIMetadataPopover } from "@/components/media/ai-metadata-popover";
import { ProofreadPlugin, proofreadKey, textOffsetToPos } from "./proofread-plugin";
import type { ProofreadMatch } from "./proofread-plugin";

interface Props {
  value: string;
  onChange: (val: unknown) => void;
  disabled?: boolean;
  /** Sticky toolbar offset from top in px (default 0). Top-level editors pass header height. */
  stickyOffset?: number;
  /** Whitelist of toolbar features. If omitted, all features available. */
  features?: string[];
}

type HeadingKey = "paragraph" | "h1" | "h2" | "h3";

const HEADING_OPTIONS: { key: HeadingKey; label: string; fontSize: string; fontWeight: string }[] = [
  { key: "paragraph", label: "editor.richText.heading.paragraph", fontSize: "14px", fontWeight: "400" },
  { key: "h1",        label: "editor.richText.heading.h1", fontSize: "26px", fontWeight: "700" },
  { key: "h2",        label: "editor.richText.heading.h2", fontSize: "20px", fontWeight: "700" },
  { key: "h3",        label: "editor.richText.heading.h3", fontSize: "16px", fontWeight: "600" },
];

/* ─── Confirm-delete hook ───────────────────────────────────────── */
function useConfirmDelete(onDelete: () => void, timeout = 3500) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const request = () => {
    setConfirming(true);
    timer.current = setTimeout(() => setConfirming(false), timeout);
  };
  const confirm = () => {
    if (timer.current) clearTimeout(timer.current);
    onDelete();
  };
  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    setConfirming(false);
  };
  return { confirming, request, confirm, cancel };
}

/* ─── Context toolbar button + separator (shared by NodeViews + main toolbar) ── */
function CtxBtn({ title, active, danger, onClick, children }: {
  title: string; active?: boolean; danger?: boolean; onClick: () => void; children: React.ReactNode;
}) {
  return (
    <button
      data-testid="ctx-btn"
      type="button"
      title={title}
      onMouseDown={(e) => { e.preventDefault(); onClick(); }}
      style={{
        display: "flex", alignItems: "center", justifyContent: "center",
        width: "28px", height: "28px", borderRadius: "6px", border: "none",
        cursor: "pointer", transition: "background 120ms",
        backgroundColor: active ? "rgba(255,255,255,0.12)" : "transparent",
        color: danger ? "var(--destructive)" : active ? "var(--foreground)" : "var(--muted-foreground)",
      }}
      onMouseEnter={e => { if (!active) (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
      onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = active ? "rgba(255,255,255,0.12)" : "transparent"; }}
    >
      {children}
    </button>
  );
}

/* ─── Shared drag handle ────────────────────────────────────────── */
// data-drag-handle tells ProseMirror to only start node-drag when mousedown
// originates here. TipTap sets draggable="true" on the NodeViewWrapper root
// automatically when the node spec has draggable: true.
function DragHandle() {
  return (
    <div
      data-drag-handle
      contentEditable={false}
      className="drag-handle"
      style={{
        position: "absolute",
        left: "-22px",
        top: "50%",
        transform: "translateY(-50%)",
        width: "16px",
        height: "22px",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "grab",
        borderRadius: "3px",
        userSelect: "none",
        color: "var(--muted-foreground)",
        opacity: 0,
        transition: "opacity 120ms",
      }}
    >
      <svg width="8" height="14" viewBox="0 0 8 14" fill="currentColor">
        <circle cx="2" cy="2"  r="1.4"/>
        <circle cx="6" cy="2"  r="1.4"/>
        <circle cx="2" cy="7"  r="1.4"/>
        <circle cx="6" cy="7"  r="1.4"/>
        <circle cx="2" cy="12" r="1.4"/>
        <circle cx="6" cy="12" r="1.4"/>
      </svg>
    </div>
  );
}

/* ─── Text drag-and-drop ────────────────────────────────────────── */
const TextDragDrop = Extension.create({
  name: "textDragDrop",
  priority: 200,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey("textDragDrop"),
        props: {
          handleDOMEvents: {
            mousedown(view, event) {
              if (event.button !== 0) return false;
              const { selection } = view.state;
              if (selection.empty) return false;
              const pos = view.posAtCoords({ left: event.clientX, top: event.clientY });
              if (!pos || pos.pos < selection.from || pos.pos > selection.to) return false;

              // Click is inside existing selection — initiate drag instead of re-selecting
              const dom = view.dom as HTMLElement;
              dom.draggable = true;

              const onDragStart = (e: DragEvent) => {
                const slice = view.state.selection.content();
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (view as any).dragging = { slice, move: !e.altKey };
                dom.draggable = false;
                dom.removeEventListener("dragstart", onDragStart);
                dom.removeEventListener("mouseup", onMouseUp);
              };
              const onMouseUp = () => {
                dom.draggable = false;
                dom.removeEventListener("dragstart", onDragStart);
                dom.removeEventListener("mouseup", onMouseUp);
              };
              dom.addEventListener("dragstart", onDragStart);
              dom.addEventListener("mouseup", onMouseUp);
              return false;
            },
          },
        },
      }),
    ];
  },
});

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
const ResizableImage = TipTapImage.extend({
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

const BlockMarker = TipTapNode.create({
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

const VideoEmbed = TipTapNode.create({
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

/* ─── Audio embed node + NodeView ───────────────────────────── */
function AudioNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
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
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", "audio");
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const { url } = await res.json();
      updateAttributes({ src: url, title: file.name });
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

const AudioEmbed = TipTapNode.create({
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

/* ─── Interactive embed node + NodeView ─────────────────────── */
function InteractiveNodeView({ node, deleteNode, updateAttributes, selected }: NodeViewProps) {
  const t = useT();
  const { interactiveId, title, align, width } = node.attrs as { interactiveId: string; title: string; align: string; width: string };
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
          <iframe
            src={`/api/interactives/${interactiveId}/preview`}
            style={{ width: "100%", height: "100%", border: "none" }}
            title={title || t("editor.richText.interactive.preview")}
          />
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

const InteractiveEmbed = TipTapNode.create({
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

/* ─── Map embed node + NodeView ────────────────────────────── */
function MapEmbedNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
  const { address, zoom } = node.attrs as { address: string; zoom: string };
  const [editing, setEditing] = useState(!address);
  const [inputVal, setInputVal] = useState(address);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<unknown>(null);
  const del = useConfirmDelete(deleteNode);

  // Render Leaflet map when address is set
  useEffect(() => {
    if (!address || !mapContainerRef.current || mapInstanceRef.current) return;
    let cancelled = false;

    (async () => {
      const L = (await import("leaflet")).default;
      // CSS-import for sideeffekt. Bar et @ts-expect-error indtil next 16.3.3,
      // som selv fik typer for .css-moduler — direktivet blev dermed UBRUGT, og
      // tsc afviser et ubrugt @ts-expect-error. Importen er uændret.
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !mapContainerRef.current) return;

      try {
        const res = await fetch(
          `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}&limit=1`,
          { headers: { "User-Agent": "webhouse-cms/1.0" } },
        );
        const results = await res.json();
        if (cancelled || !results.length || !mapContainerRef.current) return;

        const lat = parseFloat(results[0].lat);
        const lng = parseFloat(results[0].lon);
        const z = parseInt(zoom || "14", 10);

        const map = L.map(mapContainerRef.current, { center: [lat, lng], zoom: z, zoomControl: true, attributionControl: false });
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19 }).addTo(map);
        const icon = L.icon({
          iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
          iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
          shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
          iconSize: [25, 41], iconAnchor: [12, 41],
        });
        L.marker([lat, lng], { icon }).addTo(map);
        mapInstanceRef.current = map;
      } catch { /* geocoding failed */ }
    })();

    return () => { cancelled = true; };
  }, [address, zoom]);

  // Cleanup map on unmount
  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        (mapInstanceRef.current as { remove: () => void }).remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  return (
    <NodeViewWrapper draggable style={{ margin: "0.75rem 0", position: "relative" }}>
      <DragHandle />
      <div style={{
        borderRadius: "8px", overflow: "hidden",
        border: selected ? "2px solid var(--primary)" : "1px solid var(--border)",
      }}>
        {address && !editing ? (
          <>
            <div ref={mapContainerRef} style={{ width: "100%", height: 250 }} />
            <div style={{
              padding: "0.375rem 0.75rem", fontSize: "0.72rem", color: "var(--muted-foreground)",
              background: "var(--card)", display: "flex", alignItems: "center", justifyContent: "space-between",
            }}>
              <span>📍 {address}</span>
              <span style={{ display: "flex", gap: "0.25rem" }}>
                <button data-testid="map-edit-button" type="button" onClick={() => { setEditing(true); setInputVal(address); }}
                  style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>
                  {t("editor.richText.edit")}
                </button>
                {del.confirming ? (
                  <>
                    <span style={{ fontSize: "0.65rem", color: "var(--destructive)", fontWeight: 500, padding: "0 2px" }}>{t("editor.richText.removeConfirm")}</span>
                    <button data-testid="map-delete-confirm" type="button" onClick={del.confirm}
                      style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "none", background: "var(--destructive)", color: "#fff", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.yes")}</button>
                    <button data-testid="map-delete-cancel" type="button" onClick={del.cancel}
                      style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", cursor: "pointer", lineHeight: 1 }}>{t("editor.richText.no")}</button>
                  </>
                ) : (
                  <button data-testid="map-delete-trigger" type="button" onClick={del.request}
                    style={{ fontSize: "0.6rem", padding: "0.1rem 0.35rem", borderRadius: "3px", border: "1px solid var(--border)", background: "transparent", color: "var(--muted-foreground)", cursor: "pointer", lineHeight: 1 }}>×</button>
                )}
              </span>
            </div>
          </>
        ) : (
          <div style={{ padding: "1.5rem", display: "flex", flexDirection: "column", alignItems: "center", gap: "0.5rem", background: "var(--card)" }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="var(--muted-foreground)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
            <form data-testid="map-address-form" onSubmit={(e) => {
              e.preventDefault();
              if (inputVal.trim()) {
                // Destroy old map before re-rendering
                if (mapInstanceRef.current) {
                  (mapInstanceRef.current as { remove: () => void }).remove();
                  mapInstanceRef.current = null;
                }
                updateAttributes({ address: inputVal.trim() });
                setEditing(false);
              }
            }} style={{ display: "flex", gap: "0.25rem", width: "100%", maxWidth: 320 }}>
              <input
                data-testid="map-address-input"
                type="text"
                value={inputVal}
                onChange={(e) => setInputVal(e.target.value)}
                placeholder={t("editor.richText.map.placeholder")}
                autoFocus
                style={{
                  flex: 1, padding: "0.35rem 0.5rem", fontSize: "0.8rem", borderRadius: "6px",
                  border: "1px solid var(--border)", background: "var(--background)",
                  color: "var(--foreground)", outline: "none",
                }}
              />
              <button data-testid="map-show-button" type="submit" style={{
                padding: "0.35rem 0.75rem", borderRadius: "6px", border: "none",
                background: "var(--brand)", color: "var(--brand-foreground)", fontSize: "0.75rem",
                fontWeight: 600, cursor: "pointer",
              }}>
                {t("editor.richText.map.show")}
              </button>
            </form>
          </div>
        )}
      </div>
    </NodeViewWrapper>
  );
}

const MapEmbed = TipTapNode.create({
  name: "mapEmbed",
  group: "block",
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      address: { default: "" },
      zoom:    { default: "14" },
    };
  },

  parseHTML() {
    return [
      { tag: "cms-map[data-address]", getAttrs: (el) => ({
        address: (el as Element).getAttribute("data-address") ?? "",
        zoom:    (el as Element).getAttribute("data-zoom") ?? "14",
      }) },
    ];
  },

  renderHTML({ node }) {
    return ["cms-map", {
      "data-address": node.attrs.address,
      "data-zoom": node.attrs.zoom,
    }];
  },

  addStorage() {
    return {
      markdown: {
        serialize(state: { write: (s: string) => void; closeBlock: (node: unknown) => void }, node: { attrs: Record<string, unknown> }) {
          const { address, zoom } = node.attrs as { address: string; zoom: string };
          state.write(`!!MAP[${address}|${zoom}]`);
          state.closeBlock(node);
        },
        parse: {
          updateDOM(dom: Element) {
            dom.querySelectorAll("p").forEach((p) => {
              const text = (p.textContent ?? "").trim();
              const m = text.match(/^!!MAP\[([^|]+)\|?(\d*)\]$/);
              if (!m) return;
              const el = document.createElement("cms-map");
              el.setAttribute("data-address", m[1]);
              el.setAttribute("data-zoom", m[2] || "14");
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
        if (node?.type.name !== "mapEmbed") return false;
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
        if (node?.type.name !== "mapEmbed") return false;
        const end = selection.from + node.nodeSize;
        editor.chain().insertContentAt(end, { type: "paragraph" }).setTextSelection(end + 1).run();
        return true;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(MapEmbedNodeView);
  },
});

/* ─── File attachment node + NodeView ──────────────────────── */
function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function FileNodeView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const t = useT();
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
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", "files");
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const { url } = await res.json();
      updateAttributes({ src: url, filename: file.name, size: formatFileSize(file.size) });
    } finally {
      setUploading(false);
    }
  };

  const openMediaBrowser = () => {
    setMediaBrowserOpen(true);
    setMediaLoading(true);
    setMediaSearch("");
    fetch("/api/media")
      .then((r) => r.json())
      .then((items: Array<{ name: string; url: string; isImage: boolean; mediaType?: string; size: number }>) => {
        setMediaItems(items);
      })
      .catch(() => setMediaItems([]))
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

const FileAttachment = TipTapNode.create({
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

/* ─── Callout node + NodeView ──────────────────────────────── */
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

const Callout = TipTapNode.create({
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
              const variant = match[1].toLowerCase();
              // Remove the marker text from the first paragraph. Cut it out of the FIRST TEXT NODE
              // only: assigning `firstP.textContent` wiped every inline element in the paragraph, so
              // **bold**, *italic*, `code` and links in a callout's first paragraph were lost on load
              // (F213.2 round-trip test, 2 Dec 2026).
              const lead = firstP.firstChild;
              if (lead && lead.nodeType === 3 && (lead.textContent ?? "").startsWith(match[0])) {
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

const SnippetEmbed = TipTapNode.create({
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

const SvgEmbed = TipTapNode.create({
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

/* ─── Toolbar button ─────────────────────────────────────────── */
function Btn({
  tooltip, active, disabled, onClick, children, testId,
}: {
  tooltip: string; active?: boolean; disabled?: boolean;
  onClick: () => void; children: React.ReactNode; testId?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-testid={testId}
            onMouseDown={(e) => { e.preventDefault(); onClick(); }}
            disabled={disabled}
            aria-label={tooltip}
            className={cn(
              "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
              active
                ? "bg-white/12 text-foreground" // i18n-ignore: CSS class names
                : "text-muted-foreground hover:bg-white/8 hover:text-foreground", // i18n-ignore: CSS class names
              disabled && "opacity-20 pointer-events-none", // i18n-ignore: CSS class names
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

function Sep() {
  return <div style={{ width: "1px", height: "1.25rem", backgroundColor: "var(--border)", margin: "0 0.5rem", flexShrink: 0 }} />;
}

function CtxSep() {
  return <div style={{ width: "1px", height: "1rem", backgroundColor: "var(--border)", margin: "0 0.25rem", flexShrink: 0 }} />;
}

/* ─── Link dialog with internal-page autocomplete ───────────── */
type InternalLink = { title: string; url: string; collectionLabel: string; status: string };

function LinkPopup({ onConfirm, onRemove, onClose, initial }: {
  onConfirm: (url: string) => void;
  onRemove: () => void;
  onClose: () => void;
  initial: string;
}) {
  const t = useT();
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
        const res = await fetch(`/api/internal-links?q=${encodeURIComponent(url)}`);
        const data: InternalLink[] = await res.json();
        setSuggestions(Array.isArray(data) ? data : []);
        setSelectedIdx(0);
        setShowSuggestions(true);
      } catch { setSuggestions([]); }
    }, 150);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [url]);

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

/* ─── Main editor ─────────────────────────────────────────────── */
function RichTextEditorInner({ value, onChange, disabled, stickyOffset = 132, features }: Props) {
  const t = useT();
  // Feature check: if features whitelist is set, only show those toolbar items
  const has = (feature: string) => !features || features.includes(feature);
  const creatingRef = useRef(true); // suppress onChange during onCreate
  const lastValueRef = useRef(value || ""); // track last value to skip no-op onChange
  const [headingOpen, setHeadingOpen] = useState(false);
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const highlightRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);
  const [blockSearch, setBlockSearch] = useState("");
  const [replacePos, setReplacePos] = useState<number | null>(null);
  const [availableBlocks, setAvailableBlocks] = useState<{ slug: string; label: string; blockType: string }[]>([]);
  const [blocksLoading, setBlocksLoading] = useState(false);
  const [showInteractivePicker, setShowInteractivePicker] = useState(false);
  const [showSnippetPicker, setShowSnippetPicker] = useState(false);
  const [showVideoDialog, setShowVideoDialog] = useState(false);
  const [videoUrl, setVideoUrl] = useState("");
  const [intSearch, setIntSearch] = useState("");
  const [snippetSearch, setSnippetSearch] = useState("");
  const [availableInteractives, setAvailableInteractives] = useState<{ id: string; title: string }[]>([]);
  const [interactivesLoading, setInteractivesLoading] = useState(false);
  const [availableSnippets, setAvailableSnippets] = useState<{ slug: string; title: string; lang: string; code: string }[]>([]);
  const [snippetsLoading, setSnippetsLoading] = useState(false);
  const [hasSnippetsCollection, setHasSnippetsCollection] = useState(false);
  const [showSvgPicker, setShowSvgPicker] = useState(false);
  const [svgSearch, setSvgSearch] = useState("");
  const [availableSvgs, setAvailableSvgs] = useState<{ slug: string; src: string; name: string }[]>([]);
  const [svgsLoading, setSvgsLoading] = useState(false);
  const headingRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [showAudioPicker, setShowAudioPicker] = useState(false);
  const [showImageMediaBrowser, setShowImageMediaBrowser] = useState(false);
  const [showAudioMediaBrowser, setShowAudioMediaBrowser] = useState(false);
  const [mediaBrowserItems, setMediaBrowserItems] = useState<Array<{ name: string; url: string; isImage: boolean; mediaType?: string; size: number }>>([]);
  const [mediaBrowserLoading, setMediaBrowserLoading] = useState(false);
  const [mediaBrowserSearch, setMediaBrowserSearch] = useState("");
  const [mediaBrowserPage, setMediaBrowserPage] = useState(1);
  const [mediaBrowserAiMeta, setMediaBrowserAiMeta] = useState<Record<string, { caption?: string; alt?: string; tags?: string[] }>>({});
  const imagePickerRef = useRef<HTMLDivElement>(null);
  const audioPickerRef = useRef<HTMLDivElement>(null);
  const [showMediaDropdown, setShowMediaDropdown] = useState(false);
  const [mediaSubMenu, setMediaSubMenu] = useState<"image" | "audio" | "map" | null>(null);
  const mediaDropdownRef = useRef<HTMLDivElement>(null);
  const [showSource, setShowSource] = useState(false);
  const [sourceText, setSourceText] = useState("");

  // ── F109 Inline Proofreading state ──
  const [proofreadActive, setProofreadActive] = useState(false);
  const [proofreadMatches, setProofreadMatches] = useState<ProofreadMatch[]>([]);
  const [proofreadIndex, setProofreadIndex] = useState(0);
  const [proofreadLoading, setProofreadLoading] = useState(false);

  // F153: hide the ✨ AI bubble menu when the tenant has `ai` turned off.
  const canUse = useCapabilities();

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    extensions: [
      StarterKit.configure({
        link: false,       // configured separately below
      }),
      Placeholder.configure({ placeholder: t("editor.richText.placeholder") }),
      TipTapLink.configure({ openOnClick: false }),
      Superscript,
      Subscript,
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      TextStyle,
      Highlight.configure({ multicolor: true }),
      Color,
      ResizableImage.configure({ inline: false }),
      BlockMarker,
      VideoEmbed,
      AudioEmbed,
      FileAttachment,
      MapEmbed,
      InteractiveEmbed,
      SnippetEmbed,
      SvgEmbed,
      Callout,
      TextDragDrop,
      Table.configure({ resizable: false }),
      TableRow,
      TableHeader,
      TableCell,
      Markdown.configure({ html: true, transformPastedText: true }),
      ProofreadPlugin,
    ],
    content: value || "",
    editable: !disabled,
    onCreate: ({ editor }) => {
      creatingRef.current = true;
      // Fallback: scan for paragraphs containing !!INTERACTIVE[...] or !!FILE[...]
      // text that survived markdown parsing, and convert them to proper embed nodes.
      // Collect replacements from end to start to preserve positions.
      const { doc } = editor.state;
      const replacements: { pos: number; end: number; node: typeof doc }[] = [];
      doc.descendants((node, pos) => {
        if (node.type.name !== "paragraph") return;
        const text = node.textContent;
        const intMatch = text.match(/^!!INTERACTIVE\[([^\]]+)\]$/);
        if (intMatch) {
          const parts = intMatch[1].split("|");
          const id = parts[0];
          let title = "", alignVal = "", widthVal = "", heightVal = "";
          for (let i = 1; i < parts.length; i++) {
            if (parts[i].startsWith("align:")) alignVal = parts[i].slice(6);
            else if (parts[i].startsWith("width:")) widthVal = parts[i].slice(6);
            else if (parts[i].startsWith("height:")) heightVal = parts[i].slice(7);
            else if (!title) title = parts[i];
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          replacements.push({ pos, end: pos + node.nodeSize, node: editor.schema.nodes.interactiveEmbed.create({ interactiveId: id, title, align: alignVal, width: widthVal, height: heightVal }) as any });
        }
        // {{snippet:slug}} fallback
        const snippetMatch = text.match(/^\{\{snippet:([a-z0-9-]+)\}\}$/);
        if (snippetMatch) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          replacements.push({ pos, end: pos + node.nodeSize, node: editor.schema.nodes.snippetEmbed.create({ slug: snippetMatch[1] }) as any });
        }
        // {{svg:slug}} or {{svg:slug|caption}} fallback
        const svgMatch = text.match(/^\{\{svg:([\w-]+)(?:\|(.*))?\}\}$/);
        if (svgMatch) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          replacements.push({ pos, end: pos + node.nodeSize, node: editor.schema.nodes.svgEmbed.create({ slug: svgMatch[1], caption: svgMatch[2] ?? "" }) as any });
        }
      });
      if (replacements.length > 0) {
        // Defer dispatch to a microtask to avoid flushSync warnings when
        // NodeViews mount during the initial editor render (React 19 + TipTap v3).
        const reversed = replacements.reverse();
        queueMicrotask(() => {
          const tr = editor.state.tr;
          for (const r of reversed) {
            tr.replaceWith(r.pos, r.end, r.node);
          }
          editor.view.dispatch(tr);
        });
      }
      // Allow onUpdate to fire normally after onCreate completes
      requestAnimationFrame(() => { creatingRef.current = false; });
    },
    onUpdate: ({ editor }) => {
      if (creatingRef.current) return;
      const md = (editor.storage as any).markdown.getMarkdown();
      if (md === lastValueRef.current) return; // skip if content didn't actually change
      lastValueRef.current = md;
      onChange(md);
    },
    editorProps: {
      // F150: strip Word/Office paste cruft before ProseMirror parses, so the
      // junk never round-trips into stored Markdown (html:true serialiser).
      transformPastedHTML: (html) => sanitizeWordPasteHtml(html),
      attributes: {
        class: "rte outline-none min-h-[120px]",
        // Block browser extensions (Grammarly, spell-checkers) from injecting
        // DOM nodes that break React's reconciliation with ProseMirror
        "data-gramm": "false",
        "data-gramm_editor": "false",
        "data-enable-grammarly": "false",
        translate: "no",
      },
    },
  });

  // Reactive toolbar state — updates on cursor move and selection change
  const toolbarState = useEditorState({
    editor,
    selector: (ctx) => ({
      isImage: ctx.editor?.isActive("image") ?? false,
      imageSrc: (ctx.editor?.isActive("image")
        ? (ctx.editor?.getAttributes("image").src as string | undefined) ?? null
        : null) as string | null,
      imageAlt: (ctx.editor?.isActive("image")
        ? (ctx.editor?.getAttributes("image").alt as string | undefined) ?? ""
        : "") as string,
      imageAlign: (ctx.editor?.isActive("image")
        ? (ctx.editor?.getAttributes("image").align as string | undefined) ?? "center"
        : null) as string | null,
      isVideo: ctx.editor?.isActive("videoEmbed") ?? false,
      videoAlign: (ctx.editor?.isActive("videoEmbed")
        ? (ctx.editor?.getAttributes("videoEmbed").align as string | undefined) ?? "center"
        : null) as string | null,
      isAudio: ctx.editor?.isActive("audioEmbed") ?? false,
      audioAlign: (ctx.editor?.isActive("audioEmbed")
        ? (ctx.editor?.getAttributes("audioEmbed").align as string | undefined) ?? "center"
        : null) as string | null,
      isInteractive: ctx.editor?.isActive("interactiveEmbed") ?? false,
      interactiveAlign: (ctx.editor?.isActive("interactiveEmbed")
        ? (ctx.editor?.getAttributes("interactiveEmbed").align as string | undefined) ?? "center"
        : null) as string | null,
      isFile: ctx.editor?.isActive("fileAttachment") ?? false,
      isCallout: ctx.editor?.isActive("callout") ?? false,
      calloutVariant: (ctx.editor?.isActive("callout")
        ? (ctx.editor?.getAttributes("callout").variant as string | undefined) ?? "info"
        : null) as string | null,
      // Mark states for toolbar reactivity (v3: no auto-rerender on transaction)
      isBold: ctx.editor?.isActive("bold") ?? false,
      isItalic: ctx.editor?.isActive("italic") ?? false,
      isStrike: ctx.editor?.isActive("strike") ?? false,
      isCode: ctx.editor?.isActive("code") ?? false,
      isBulletList: ctx.editor?.isActive("bulletList") ?? false,
      isOrderedList: ctx.editor?.isActive("orderedList") ?? false,
      isBlockquote: ctx.editor?.isActive("blockquote") ?? false,
      isCodeBlock: ctx.editor?.isActive("codeBlock") ?? false,
      isLink: ctx.editor?.isActive("link") ?? false,
      isTable: ctx.editor?.isActive("table") ?? false,
      isUnderline: ctx.editor?.isActive("underline") ?? false,
      isSuperscript: ctx.editor?.isActive("superscript") ?? false,
      isSubscript: ctx.editor?.isActive("subscript") ?? false,
      isHighlight: ctx.editor?.isActive("highlight") ?? false,
      textAlign: (ctx.editor?.isActive({ textAlign: "center" }) ? "center"
        : ctx.editor?.isActive({ textAlign: "right" }) ? "right"
        : "left") as string,
      headingLevel: (ctx.editor?.isActive("heading")
        ? (ctx.editor?.getAttributes("heading").level as number) ?? 0
        : 0) as number,
    }),
  });

  // Sync value prop → editor content.
  // Runs on mount (when editor becomes available) and when value changes externally.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    // Don't overwrite while user is actively typing
    if (editor.isFocused) return;
    const current = (editor.storage as any).markdown.getMarkdown();
    if (value !== current) {
      queueMicrotask(() => {
        editor.commands.setContent(value || "", { emitUpdate: false });
      });
    }
  }, [value, editor]);

  // Close dropdowns on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (headingRef.current && !headingRef.current.contains(e.target as Node)) setHeadingOpen(false);
      if (linkRef.current && !linkRef.current.contains(e.target as Node)) setLinkOpen(false);
      if (imagePickerRef.current && !imagePickerRef.current.contains(e.target as Node)) setShowImagePicker(false);
      if (audioPickerRef.current && !audioPickerRef.current.contains(e.target as Node)) setShowAudioPicker(false);
      if (mediaDropdownRef.current && !mediaDropdownRef.current.contains(e.target as Node)) { setShowMediaDropdown(false); setMediaSubMenu(null); }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    if (!showInteractivePicker) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowInteractivePicker(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showInteractivePicker]);

  // Fetch snippets after initial mount (deferred to avoid flushSync during editor render)
  useEffect(() => {
    const timer = setTimeout(() => {
      fetch("/api/cms/snippets").then((r) => r.json()).then((data) => {
        setHasSnippetsCollection(data.hasCollection ?? false);
        setAvailableSnippets(data.snippets ?? []);
      }).catch(() => {});
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!showSnippetPicker) return;
    // Re-fetch when picker opens
    setSnippetsLoading(true);
    fetch("/api/cms/snippets").then((r) => r.json()).then((data) => {
      setAvailableSnippets(data.snippets ?? []);
    }).catch(() => {}).finally(() => setSnippetsLoading(false));
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowSnippetPicker(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showSnippetPicker]);

  useEffect(() => {
    if (!showImageMediaBrowser) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowImageMediaBrowser(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showImageMediaBrowser]);

  useEffect(() => {
    if (!showAudioMediaBrowser) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setShowAudioMediaBrowser(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showAudioMediaBrowser]);

  function activeKey(): HeadingKey {
    if (!editor) return "paragraph";
    if (toolbarState?.headingLevel === 1) return "h1";
    if (toolbarState?.headingLevel === 2) return "h2";
    if (toolbarState?.headingLevel === 3) return "h3";
    return "paragraph";
  }

  function applyHeading(key: HeadingKey) {
    if (!editor) return;
    if (key === "paragraph") editor.chain().focus().setParagraph().run();
    else editor.chain().focus().setHeading({ level: parseInt(key[1]) as 1 | 2 | 3 }).run();
    setHeadingOpen(false);
  }

  function applyLink(url: string) {
    if (!editor) return;
    const trimmed = url.trim();
    if (!trimmed) { editor.chain().focus().unsetLink().run(); }
    else { editor.chain().focus().setLink({ href: trimmed }).run(); }
    setLinkOpen(false);
  }

  function insertTable() {
    if (!editor) return;
    editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
  }

  function openImageMediaBrowser() {
    setShowImagePicker(false);
    setShowImageMediaBrowser(true);
    setMediaBrowserLoading(true);
    setMediaBrowserSearch("");
    fetch("/api/media")
      .then((r) => r.json())
      .then((items: Array<{ name: string; url: string; isImage: boolean; mediaType?: string; size: number }>) => {
        // Filter out WebP variants (e.g. hero-400w.webp) — only show originals
        setMediaBrowserItems(items.filter((i) => i.isImage && !/-\d+w\.webp$/i.test(i.name)));
      })
      .catch(() => setMediaBrowserItems([]))
      .finally(() => setMediaBrowserLoading(false));
    // Also fetch AI metadata for search
    fetch("/api/media/ai-analyzed?meta=1")
      .then((r) => r.json())
      .then((data) => {
        if (data?.meta) setMediaBrowserAiMeta(data.meta);
      })
      .catch(() => {});
  }

  function openAudioMediaBrowser() {
    setShowAudioPicker(false);
    setShowAudioMediaBrowser(true);
    setMediaBrowserLoading(true);
    setMediaBrowserSearch("");
    fetch("/api/media")
      .then((r) => r.json())
      .then((items: Array<{ name: string; url: string; isImage: boolean; mediaType?: string; size: number }>) => {
        setMediaBrowserItems(items.filter((i) => i.mediaType === "audio"));
      })
      .catch(() => setMediaBrowserItems([]))
      .finally(() => setMediaBrowserLoading(false));
  }

  /** Try to auto-fill alt text from AI metadata for a just-inserted image.
   *  Picks per-locale alt when available (reads doc locale from closest form context). */
  const tryAutoFillAlt = useCallback((imageUrl: string) => {
    if (!editor) return;
    fetch(`/api/media/ai-meta?file=${encodeURIComponent(imageUrl)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!data) return;
        // Pick best alt: per-locale > legacy single field
        // Read doc locale from the editor form's data attribute (set by document-editor)
        const docLocale = document.querySelector<HTMLElement>("[data-doc-locale]")?.dataset.docLocale;
        let bestAlt: string | null = null;
        if (docLocale && data.alts?.[docLocale]) {
          bestAlt = data.alts[docLocale];
        } else if (data.alt) {
          bestAlt = data.alt;
        } else if (data.alts) {
          bestAlt = Object.values(data.alts)[0] as string ?? null;
        }
        if (!bestAlt) return;
        // Find the image node with this src and update its alt
        const { doc } = editor.state;
        let found = false;
        doc.descendants((node, pos) => {
          if (found) return false;
          if (node.type.name === "image" && node.attrs.src === imageUrl) {
            const currentAlt = node.attrs.alt ?? "";
            const filename = imageUrl.split("/").pop() ?? "";
            if (!currentAlt || currentAlt === filename) {
              editor.chain().command(({ tr }) => {
                tr.setNodeMarkup(pos, undefined, { ...node.attrs, alt: bestAlt });
                return true;
              }).run();
            }
            found = true;
          }
        });
      })
      .catch(() => { /* ignore — alt fill is best-effort */ });
  }, [editor]);

  const uploadImage = useCallback(async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: fd });
      const { url } = await res.json();
      editor?.chain().focus().setImage({ src: url, alt: file.name }).run();
      tryAutoFillAlt(url);
    } finally {
      setUploading(false);
    }
  }, [editor, tryAutoFillAlt]);

  const openBlockPicker = useCallback(() => {
    setReplacePos(null);
    setBlockSearch("");
    setBlockPickerOpen(true);
  }, []);

  const closeBlockPicker = useCallback(() => {
    setBlockPickerOpen(false);
    setReplacePos(null);
    setBlockSearch("");
  }, []);

  const insertBlock = useCallback((slug: string, label: string) => {
    if (!editor) return;
    if (replacePos !== null) {
      // Replace existing BlockMarker node at replacePos
      editor.chain().command(({ tr, state }) => {
        const node = state.doc.nodeAt(replacePos);
        if (node?.type.name === "blockMarker") {
          tr.replaceWith(replacePos, replacePos + node.nodeSize,
            state.schema.nodes.blockMarker.create({ slug, label })
          );
        }
        return true;
      }).run();
    } else {
      // Insert block + ensure a paragraph follows so the cursor can land there
      editor.chain().focus()
        .insertContent({ type: "blockMarker", attrs: { slug, label } })
        .command(({ tr, state }) => {
          const pos = state.selection.from;
          if (pos >= state.doc.content.size) {
            tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create());
          }
          return true;
        })
        .run();
    }
    closeBlockPicker();
  }, [editor, replacePos, closeBlockPicker]);

  // On mount: fetch block labels and update any BlockMarker nodes that only have slug
  useEffect(() => {
    if (!editor) return;
    fetch("/api/cms/blocks")
      .then(r => r.ok ? r.json() : [])
      .then((docs: { slug: string; data: { label?: string; blockType?: string } }[]) => {
        const labelMap: Record<string, string> = Object.fromEntries(
          docs.map(d => [d.slug, d.data?.label ?? d.slug])
        );
        setAvailableBlocks(docs.map(d => ({
          slug: d.slug,
          label: d.data?.label ?? d.slug,
          blockType: d.data?.blockType ?? "unknown",
        })));
        // Update any BlockMarker nodes missing their label
        const { state } = editor;
        const tr = state.tr;
        let changed = false;
        state.doc.descendants((node, pos) => {
          if (node.type.name === "blockMarker" && node.attrs.slug) {
            const newLabel = labelMap[node.attrs.slug as string];
            if (newLabel && newLabel !== node.attrs.label) {
              tr.setNodeMarkup(pos, undefined, { ...node.attrs, label: newLabel });
              changed = true;
            }
          }
        });
        if (changed) editor.view.dispatch(tr);
      })
      .catch(() => {});

    // Let BlockMarkerView trigger the picker in replace mode via storage callback
    (editor.storage as any).blockMarker = (editor.storage as any).blockMarker ?? {};
    (editor.storage as any).blockMarker.openPicker = (pos: number) => {
      setReplacePos(pos);
      setBlockPickerOpen(true);
      setBlockSearch("");
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const curKey = activeKey();
  const curLabel = t(HEADING_OPTIONS.find(h => h.key === curKey)?.label ?? "editor.richText.heading.paragraph");
  const currentLink = editor?.getAttributes("link").href ?? "";

  return (
    <TooltipProvider delay={700}>
      <div className={cn(
        "rounded-lg border border-border overflow-visible",
        "focus-within:ring-1 focus-within:ring-ring focus-within:border-ring transition-shadow",
        disabled && "opacity-50 pointer-events-none", // i18n-ignore: CSS class names
      )}>

        {/* ── Main Toolbar ── */}
        {!disabled && editor && (
          <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "2px", padding: "0.375rem 0.75rem", borderBottom: "1px solid var(--border)", position: "sticky", top: stickyOffset, zIndex: 20, backgroundColor: "var(--background)", borderRadius: "0.5rem 0.5rem 0 0" }}>

            <Btn tooltip={t("editor.richText.toolbar.undo")} disabled={!editor.can().undo()}
              onClick={() => editor.chain().focus().undo().run()}>
              <IconUndo />
            </Btn>
            <Btn tooltip={t("editor.richText.toolbar.redo")} disabled={!editor.can().redo()}
              onClick={() => editor.chain().focus().redo().run()}>
              <IconRedo />
            </Btn>

            <Sep />

            {/* Heading picker */}
            <div style={{ position: "relative" }} ref={headingRef}>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); setHeadingOpen(o => !o); }}
                      style={{
                        display: "flex", height: "2.25rem", alignItems: "center", gap: "0.25rem",
                        borderRadius: "0.375rem", padding: "0 0.75rem",
                        fontSize: "0.875rem", fontWeight: 500, cursor: "pointer", userSelect: "none",
                        color: headingOpen ? "var(--foreground)" : "var(--muted-foreground)",
                        backgroundColor: headingOpen ? "rgba(255,255,255,0.10)" : "transparent",
                        border: "none", transition: "background 150ms",
                      }}
                    />
                  }
                >
                  <span style={{ minWidth: "96px", textAlign: "left", fontSize: "0.875rem" }}>{curLabel}</span>
                  <IconChevronDown />
                </TooltipTrigger>
                <TooltipContent side="bottom">{t("editor.richText.toolbar.textStyle")}</TooltipContent>
              </Tooltip>

              {headingOpen && (
                <div style={{ position: "absolute", left: 0, top: "calc(100% + 6px)", zIndex: 50, borderRadius: "0.75rem", border: "1px solid var(--border)", boxShadow: "0 8px 24px rgba(0,0,0,0.4)", padding: "0.25rem 0", overflow: "hidden", minWidth: "220px", backgroundColor: "var(--card)" }}>
                  {HEADING_OPTIONS.map((h) => {
                    const isActive = curKey === h.key;
                    const isHovered = hoveredKey === h.key;
                    return (
                      <button
                        data-testid={`heading-option-${h.key}`}
                        key={h.key}
                        type="button"
                        onMouseDown={(e) => { e.preventDefault(); applyHeading(h.key); }}
                        onMouseEnter={() => setHoveredKey(h.key)}
                        onMouseLeave={() => setHoveredKey(null)}
                        style={{
                          fontSize: h.fontSize, fontWeight: h.fontWeight, lineHeight: 1.3,
                          backgroundColor: isActive ? "rgba(255,255,255,0.10)" : isHovered ? "rgba(255,255,255,0.07)" : "transparent",
                          color: "var(--foreground)", width: "100%", display: "flex",
                          alignItems: "center", justifyContent: "space-between",
                          padding: "0.625rem 1rem", textAlign: "left", border: "none", cursor: "pointer",
                        }}
                      >
                        <span>{t(h.label)}</span>
                        {isActive && <IconCheck />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <Sep />

            {has("bold") && <Btn tooltip={t("editor.richText.toolbar.bold")} active={toolbarState?.isBold ?? false}
              onClick={() => editor.chain().focus().toggleBold().run()}>
              <IconBold />
            </Btn>}
            {has("italic") && <Btn tooltip={t("editor.richText.toolbar.italic")} active={toolbarState?.isItalic ?? false}
              onClick={() => editor.chain().focus().toggleItalic().run()}>
              <IconItalic />
            </Btn>}
            {has("strike") && <Btn tooltip={t("editor.richText.toolbar.strike")} active={toolbarState?.isStrike ?? false}
              onClick={() => editor.chain().focus().toggleStrike().run()}>
              <IconStrikethrough />
            </Btn>}
            {has("underline") && <Btn tooltip={t("editor.richText.toolbar.underline")} active={toolbarState?.isUnderline ?? false}
              onClick={() => editor.chain().focus().toggleUnderline().run()}>
              <IconUnderline />
            </Btn>}
            {has("code") && <Btn tooltip={t("editor.richText.toolbar.code")} active={toolbarState?.isCode ?? false}
              onClick={() => editor.chain().focus().toggleCode().run()}>
              <IconCode />
            </Btn>}
            {has("superscript") && <Btn tooltip={t("editor.richText.toolbar.superscript")} active={toolbarState?.isSuperscript ?? false}
              onClick={() => editor.chain().focus().toggleSuperscript().run()}>
              <IconSuperscript />
            </Btn>}
            {has("subscript") && <Btn tooltip={t("editor.richText.toolbar.subscript")} active={toolbarState?.isSubscript ?? false}
              onClick={() => editor.chain().focus().toggleSubscript().run()}>
              <IconSubscript />
            </Btn>}

            {/* F150: strip formatting (inline marks + block type). With a
                selection it clears just that; with nothing selected it cleans
                the WHOLE field (select-all first) so a click always does
                something visible instead of silently no-op'ing on an empty
                selection. */}
            {(has("bold") || has("italic") || has("strike") || has("code")) && <Btn
              tooltip={t("editor.richText.toolbar.clearFormatting")} testId="clear-formatting-button"
              onClick={() => {
                const chain = editor.chain().focus();
                if (editor.state.selection.empty) chain.selectAll();
                chain.unsetAllMarks().clearNodes().run();
              }}>
              <RemoveFormatting size={16} />
            </Btn>}

            {(has("bold") || has("italic") || has("strike") || has("code")) && <Sep />}

            {has("bulletList") && <Btn tooltip={t("editor.richText.toolbar.bulletList")} active={toolbarState?.isBulletList ?? false}
              onClick={() => editor.chain().focus().toggleBulletList().run()}>
              <IconBulletList />
            </Btn>}
            {has("orderedList") && <Btn tooltip={t("editor.richText.toolbar.orderedList")} active={toolbarState?.isOrderedList ?? false}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}>
              <IconNumberedList />
            </Btn>}
            {has("blockquote") && <Btn tooltip={t("editor.richText.toolbar.blockquote")} active={toolbarState?.isBlockquote ?? false}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}>
              <IconBlockquote />
            </Btn>}
            {has("horizontalRule") && <Btn tooltip={t("editor.richText.toolbar.horizontalRule")}
              onClick={() => editor.chain().focus().setHorizontalRule().run()}>
              <IconHorizontalRule />
            </Btn>}

            {(has("bulletList") || has("orderedList") || has("blockquote") || has("horizontalRule")) && <Sep />}

            {/* Text alignment */}
            {has("textAlign") && <>
              <Btn tooltip={t("editor.richText.toolbar.alignLeft")} active={(toolbarState?.textAlign ?? "left") === "left"}
                onClick={() => editor.chain().focus().setTextAlign("left").run()}>
                <IconAlignLeft />
              </Btn>
              <Btn tooltip={t("editor.richText.toolbar.alignCenter")} active={toolbarState?.textAlign === "center"}
                onClick={() => editor.chain().focus().setTextAlign("center").run()}>
                <IconAlignCenter />
              </Btn>
              <Btn tooltip={t("editor.richText.toolbar.alignRight")} active={toolbarState?.textAlign === "right"}
                onClick={() => editor.chain().focus().setTextAlign("right").run()}>
                <IconAlignRight />
              </Btn>
              <Sep />
            </>}

            {/* Link */}
            {has("link") && <div style={{ position: "relative" }} ref={linkRef}>
              <Btn tooltip={t("editor.richText.toolbar.link")} active={toolbarState?.isLink ?? false}
                onClick={() => setLinkOpen(o => !o)}>
                <IconLink />
              </Btn>
              {linkOpen && (
                <LinkPopup
                  initial={currentLink}
                  onConfirm={applyLink}
                  onRemove={() => { editor.chain().focus().unsetLink().run(); setLinkOpen(false); }}
                  onClose={() => setLinkOpen(false)}
                />
              )}
            </div>}

            {/* Highlight */}
            {has("highlight") && <div style={{ position: "relative" }} ref={highlightRef}>
              <Btn tooltip={t("editor.richText.toolbar.highlight")} active={toolbarState?.isHighlight ?? false}
                onClick={() => setHighlightOpen(o => !o)}>
                <IconHighlight />
              </Btn>
              {highlightOpen && (
                <div style={{
                  position: "absolute", top: "100%", left: 0, zIndex: 50,
                  display: "flex", gap: "4px", padding: "6px 8px",
                  background: "var(--popover)", border: "1px solid var(--border)",
                  borderRadius: "8px", boxShadow: "0 4px 12px rgba(0,0,0,0.3)",
                  marginTop: "4px",
                }}>
                  {[
                    { color: "#bbf7d0", label: "Green" }, // i18n-ignore: colour id; title rendered via t(editor.richText.highlight.*)
                    { color: "#bfdbfe", label: "Blue" }, // i18n-ignore: colour id; title rendered via t(editor.richText.highlight.*)
                    { color: "#fde68a", label: "Yellow" }, // i18n-ignore: colour id; title rendered via t(editor.richText.highlight.*)
                    { color: "#fecaca", label: "Red" }, // i18n-ignore: colour id; title rendered via t(editor.richText.highlight.*)
                    { color: "#e9d5ff", label: "Purple" }, // i18n-ignore: colour id; title rendered via t(editor.richText.highlight.*)
                    { color: "#fed7aa", label: "Orange" }, // i18n-ignore: colour id; title rendered via t(editor.richText.highlight.*)
                  ].map(({ color, label }) => (
                    <button data-testid={`highlight-color-${label.toLowerCase()}`} key={color} type="button" title={t(`editor.richText.highlight.${label.toLowerCase()}`)}
                      onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().toggleHighlight({ color }).run(); setHighlightOpen(false); }}
                      style={{
                        width: 22, height: 22, borderRadius: "50%",
                        background: color, border: "2px solid transparent",
                        cursor: "pointer",
                        outline: (toolbarState?.isHighlight && editor.getAttributes("highlight").color === color) ? "2px solid var(--foreground)" : "none",
                        outlineOffset: "1px",
                      }} />
                  ))}
                  <button data-testid="highlight-clear-button" type="button" title={t("editor.richText.toolbar.clearHighlight")}
                    onMouseDown={(e) => { e.preventDefault(); editor.chain().focus().unsetHighlight().run(); setHighlightOpen(false); }}
                    style={{
                      width: 22, height: 22, borderRadius: "50%",
                      background: "transparent", border: "2px solid var(--border)",
                      cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
                      fontSize: "0.7rem", color: "var(--muted-foreground)",
                    }}>⌀</button>
                </div>
              )}
            </div>}

            {/* Table */}
            {has("table") && <Btn tooltip={t("editor.richText.toolbar.insertTable")} active={toolbarState?.isTable ?? false}
              onClick={insertTable}>
              <IconTable />
            </Btn>}
            {has("table") && (toolbarState?.isTable ?? false) && (
              <>
                <Btn tooltip={t("editor.richText.toolbar.addColumnBefore")} onClick={() => editor.chain().focus().addColumnBefore().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="9" y="3" width="12" height="18" rx="1"/><line x1="5" y1="9" x2="5" y2="15"/><line x1="2" y1="12" x2="8" y2="12"/></svg>
                </Btn>
                <Btn tooltip={t("editor.richText.toolbar.addColumnAfter")} onClick={() => editor.chain().focus().addColumnAfter().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="12" height="18" rx="1"/><line x1="19" y1="9" x2="19" y2="15"/><line x1="16" y1="12" x2="22" y2="12"/></svg>
                </Btn>
                <Btn tooltip={t("editor.richText.toolbar.addRowBefore")} onClick={() => editor.chain().focus().addRowBefore().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="9" width="18" height="12" rx="1"/><line x1="9" y1="5" x2="15" y2="5"/><line x1="12" y1="2" x2="12" y2="8"/></svg>
                </Btn>
                <Btn tooltip={t("editor.richText.toolbar.addRowAfter")} onClick={() => editor.chain().focus().addRowAfter().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="18" height="12" rx="1"/><line x1="9" y1="19" x2="15" y2="19"/><line x1="12" y1="16" x2="12" y2="22"/></svg>
                </Btn>
                <Btn tooltip={t("editor.richText.toolbar.deleteColumn")} onClick={() => editor.chain().focus().deleteColumn().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="6" y="3" width="12" height="18" rx="1"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>
                </Btn>
                <Btn tooltip={t("editor.richText.toolbar.deleteRow")} onClick={() => editor.chain().focus().deleteRow().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="6" width="18" height="12" rx="1"/><line x1="9" y1="9" x2="15" y2="15"/><line x1="15" y1="9" x2="9" y2="15"/></svg>
                </Btn>
                <Btn tooltip={t("editor.richText.toolbar.deleteTable")} onClick={() => editor.chain().focus().deleteTable().run()}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/></svg>
                </Btn>
              </>
            )}

            {/* Insert Media (combined dropdown) — shown if any media feature is enabled */}
            <div style={{ position: "relative" }} ref={mediaDropdownRef}>
              <Btn tooltip={uploading ? t("editor.richText.uploadingEllipsis") : t("editor.richText.toolbar.insertMedia")} disabled={uploading}
                onClick={() => { setShowMediaDropdown((o) => !o); setMediaSubMenu(null); }}>
                <LucideImage className="w-[18px] h-[18px]" />
              </Btn>
              {showMediaDropdown && (
                <div style={{
                  position: "absolute", top: "100%", left: 0, zIndex: 50,
                  marginTop: "4px", minWidth: "180px",
                  background: "var(--popover)", border: "1px solid var(--border)",
                  borderRadius: "8px", boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
                  overflow: "hidden",
                }}>
                  {mediaSubMenu === null && (<>
                    {/* Image — has sub-options */}
                    <button data-testid="media-menu-image" type="button" style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => setMediaSubMenu("image")}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}><IconImage />{t("editor.richText.image.label")}</span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                    {/* Video */}
                    <button data-testid="media-menu-video" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => { setShowMediaDropdown(false); setShowVideoDialog(true); setVideoUrl(""); }}
                    >
                      <IconVideo />{t("editor.richText.video.label")}
                    </button>
                    {/* Audio — has sub-options */}
                    <button data-testid="media-menu-audio" type="button" style={{
                      display: "flex", alignItems: "center", justifyContent: "space-between",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => setMediaSubMenu("audio")}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}><IconAudio />{t("editor.richText.audio.label")}</span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                    {/* File attachment */}
                    <button data-testid="media-menu-file" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => {
                        setShowMediaDropdown(false);
                        editor.chain().focus().insertContent({ type: "fileAttachment", attrs: { src: "", filename: "", size: "" } }).run();
                      }}
                    >
                      <IconAttachment />{t("editor.richText.file.attachment")}
                    </button>
                    {/* Map embed */}
                    {canUse("maps") && (
                    <button data-testid="media-menu-map" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => setMediaSubMenu("map")}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>
                        {t("editor.richText.map.label")}
                      </span>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                    </button>
                    )}
                  </>)}

                  {/* Image sub-menu */}
                  {mediaSubMenu === "image" && (<>
                    <button data-testid="media-submenu-back-image" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.4rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--muted-foreground)",
                      fontSize: "0.7rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => setMediaSubMenu(null)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                      {t("editor.richText.image.label")}
                    </button>
                    <div style={{ height: "1px", background: "var(--border)", margin: "2px 0" }} />
                    <button data-testid="media-submenu-upload-image" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => { setShowMediaDropdown(false); setMediaSubMenu(null); imageInputRef.current?.click(); }}
                    >
                      {t("editor.richText.uploadFile")}
                    </button>
                    <button data-testid="media-submenu-browse-image" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => { setShowMediaDropdown(false); setMediaSubMenu(null); openImageMediaBrowser(); }}
                    >
                      {t("editor.richText.browseMedia")}
                    </button>
                  </>)}

                  {/* Audio sub-menu */}
                  {mediaSubMenu === "audio" && (<>
                    <button data-testid="media-submenu-back-audio" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.4rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--muted-foreground)",
                      fontSize: "0.7rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => setMediaSubMenu(null)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                      {t("editor.richText.audio.label")}
                    </button>
                    <div style={{ height: "1px", background: "var(--border)", margin: "2px 0" }} />
                    <button data-testid="media-submenu-upload-audio" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => { setShowMediaDropdown(false); setMediaSubMenu(null); audioInputRef.current?.click(); }}
                    >
                      {t("editor.richText.uploadFile")}
                    </button>
                    <button data-testid="media-submenu-browse-audio" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.5rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--foreground)",
                      fontSize: "0.8rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => { setShowMediaDropdown(false); setMediaSubMenu(null); openAudioMediaBrowser(); }}
                    >
                      {t("editor.richText.browseMedia")}
                    </button>
                  </>)}

                  {/* Map sub-menu */}
                  {mediaSubMenu === "map" && (<>
                    <button data-testid="media-submenu-back-map" type="button" style={{
                      display: "flex", alignItems: "center", gap: "0.5rem",
                      width: "100%", padding: "0.4rem 0.75rem", border: "none",
                      background: "transparent", color: "var(--muted-foreground)",
                      fontSize: "0.7rem", cursor: "pointer", textAlign: "left",
                    }}
                      onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.07)"; }}
                      onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                      onClick={() => setMediaSubMenu(null)}
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"/></svg>
                      {t("editor.richText.map.label")}
                    </button>
                    <div style={{ height: "1px", background: "var(--border)", margin: "2px 0" }} />
                    <form data-testid="media-submenu-map-form"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const input = (e.currentTarget.elements.namedItem("mapAddress") as HTMLInputElement);
                        const addr = input?.value.trim();
                        if (addr) {
                          setShowMediaDropdown(false);
                          setMediaSubMenu(null);
                          editor.chain().focus().insertContent({ type: "mapEmbed", attrs: { address: addr, zoom: "14" } }).run();
                        }
                      }}
                      style={{ padding: "0.375rem 0.75rem", display: "flex", gap: "0.25rem" }}
                    >
                      <input
                        data-testid="media-submenu-map-address-input"
                        name="mapAddress"
                        type="text"
                        placeholder={t("editor.richText.map.placeholder")}
                        autoFocus
                        style={{
                          flex: 1, padding: "0.3rem 0.5rem", fontSize: "0.75rem", borderRadius: "4px",
                          border: "1px solid var(--border)", background: "var(--background)",
                          color: "var(--foreground)", outline: "none",
                        }}
                      />
                      <button data-testid="media-submenu-map-submit" type="submit" style={{
                        padding: "0.3rem 0.5rem", borderRadius: "4px", border: "none",
                        background: "var(--brand)", color: "var(--brand-foreground)", fontSize: "0.7rem",
                        fontWeight: 600, cursor: "pointer",
                      }}>
                        {t("editor.richText.insert")}
                      </button>
                    </form>
                  </>)}
                </div>
              )}
            </div>
            {/* Hidden file inputs for image and audio upload */}
            <input
              data-testid="toolbar-image-file-input"
              ref={imageInputRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadImage(f); e.target.value = ""; }}
            />
            <input
              ref={audioInputRef}
              type="file"
              accept="audio/*"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  editor.chain().focus().insertContent({ type: "audioEmbed", attrs: { src: "", title: f.name } }).run();
                  (async () => {
                    const fd = new FormData();
                    fd.append("file", f);
                    fd.append("folder", "audio");
                    const res = await fetch("/api/upload", { method: "POST", body: fd });
                    const { url } = await res.json();
                    const { state } = editor;
                    state.doc.descendants((node, pos) => {
                      if (node.type.name === "audioEmbed" && !node.attrs.src && node.attrs.title === f.name) {
                        editor.chain().command(({ tr }) => {
                          tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: url });
                          return true;
                        }).run();
                        return false;
                      }
                    });
                  })();
                }
                e.target.value = "";
              }}
            />

            {/* Insert Block */}
            <Btn tooltip={t("editor.richText.toolbar.insertBlock")} onClick={openBlockPicker}>
              <IconBlocks />
            </Btn>

            {/* Insert Callout */}
            {has("callout") && <Btn tooltip={t("editor.richText.toolbar.insertCallout")} onClick={() => {
              editor.chain().focus().insertContent({
                type: "callout",
                attrs: { variant: "info" },
                content: [{ type: "paragraph", content: [{ type: "text", text: t("editor.richText.callout.notePlaceholder") }] }],
              }).run();
            }}>
              <MessageSquareWarning className="w-[18px] h-[18px]" />
            </Btn>}

            {/* Insert Interactive (separate from media — Zap icon, same as sidebar) */}
            {has("interactive") && <Btn tooltip={t("editor.richText.toolbar.insertInteractive")} onClick={() => {
              setShowInteractivePicker(true);
              setIntSearch("");
              setInteractivesLoading(true);
              fetch("/api/interactives")
                .then(r => r.json())
                .then((data) => {
                  const items = Array.isArray(data) ? data : (data.interactives ?? []);
                  setAvailableInteractives(items
                    .filter((i: Record<string, string>) => i.status !== "trashed")
                    .map((i: Record<string, string>) => ({ id: i.id, title: i.name || i.title || i.id })));
                })
                .catch(() => setAvailableInteractives([]))
                .finally(() => setInteractivesLoading(false));
            }}>
              <Zap className="w-[18px] h-[18px]" />
            </Btn>}

            {hasSnippetsCollection && <Btn tooltip={t("editor.richText.toolbar.insertSnippet")} onClick={() => {
              setShowSnippetPicker(true);
              setSnippetSearch("");
            }}>
              <Braces className="w-[18px] h-[18px]" />
            </Btn>}

            <Btn tooltip={t("editor.richText.toolbar.insertSvg")} onClick={() => {
              setShowSvgPicker(true);
              setSvgSearch("");
              setSvgsLoading(true);
              fetch("/api/media")
                .then(r => r.json())
                .then((data) => {
                  const items = Array.isArray(data) ? data : (data.media ?? data.files ?? []);
                  setAvailableSvgs(items
                    .filter((i: Record<string, string>) => (i.mediaType === "svg") || /\.svg$/i.test(i.name ?? ""))
                    .map((i: Record<string, string>) => ({
                      slug: (i.name ?? "").replace(/\.svg$/i, ""),
                      src: i.url ?? `/uploads/${i.name}`,
                      name: i.name ?? "",
                    })));
                })
                .catch(() => setAvailableSvgs([]))
                .finally(() => setSvgsLoading(false));
            }}>
              <Shapes className="w-[18px] h-[18px]" />
            </Btn>

            {/* Spacer to push right-side controls to the right */}
            <div style={{ flex: 1 }} />

            {/* Zoom */}
            <div style={{ display: "flex", alignItems: "center", gap: "4px", marginRight: "0.25rem" }}>
              <button data-testid="zoom-out-button" type="button" title={t("editor.richText.toolbar.zoomOut")}
                onMouseDown={(e) => { e.preventDefault(); setZoom(z => Math.max(50, z - 10)); }}
                disabled={zoom <= 50}
                style={{ width: 28, height: 28, borderRadius: 4, border: "none", background: "transparent", cursor: zoom <= 50 ? "not-allowed" : "pointer", color: "var(--muted-foreground)", display: "flex", alignItems: "center", justifyContent: "center", opacity: zoom <= 50 ? 0.3 : 1, fontSize: "1rem" }}>
                −
              </button>
              <button data-testid="zoom-reset-button" type="button" title={t("editor.richText.toolbar.resetZoom")}
                onMouseDown={(e) => { e.preventDefault(); setZoom(100); }}
                style={{ fontSize: "0.75rem", fontFamily: "monospace", color: zoom === 100 ? "var(--muted-foreground)" : "var(--foreground)", background: "transparent", border: "none", cursor: "pointer", padding: "0 4px", minWidth: "2.5rem", textAlign: "center", fontWeight: 500 }}>
                {zoom}%
              </button>
              <button data-testid="zoom-in-button" type="button" title={t("editor.richText.toolbar.zoomIn")}
                onMouseDown={(e) => { e.preventDefault(); setZoom(z => Math.min(200, z + 10)); }}
                disabled={zoom >= 200}
                style={{ width: 28, height: 28, borderRadius: 4, border: "none", background: "transparent", cursor: zoom >= 200 ? "not-allowed" : "pointer", color: "var(--muted-foreground)", display: "flex", alignItems: "center", justifyContent: "center", opacity: zoom >= 200 ? 0.3 : 1, fontSize: "1rem" }}>
                +
              </button>
            </div>

            <Sep />

            {/* Proofread */}
            <Btn tooltip={proofreadActive ? t("editor.richText.toolbar.closeProofread") : t("editor.richText.toolbar.proofread")} active={proofreadActive} onClick={async () => {
              if (!editor) return;
              if (proofreadActive) {
                // Close proofread mode
                editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "clear" }));
                setProofreadActive(false);
                setProofreadMatches([]);
                setProofreadIndex(0);
                return;
              }
              const text = editor.getText();
              if (!text.trim()) return;
              setProofreadLoading(true);
              try {
                const res = await fetch("/api/cms/ai/proofread", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ text }),
                });
                const data = await res.json();
                if (!res.ok) { toast.error(data.error ?? t("editor.richText.toolbar.proofreadFailed")); return; }
                const corrections = data.corrections ?? [];
                if (corrections.length === 0) {
                  toast.success(t("editor.richText.proofread.noErrors", { language: data.language }));
                  return;
                }
                // Map API offsets to ProseMirror positions
                const matches: ProofreadMatch[] = corrections.map((c: { original: string; suggestion: string; reason: string; type: "spelling" | "grammar" | "style"; offset: number; length: number }, i: number) => {
                  const from = textOffsetToPos(editor.state.doc, c.offset);
                  const to = textOffsetToPos(editor.state.doc, c.offset + c.length);
                  return { id: `pf-${i}`, from, to, original: c.original, suggestion: c.suggestion, reason: c.reason, type: c.type };
                });
                // Dispatch to plugin
                editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "set", matches }));
                setProofreadMatches(matches);
                setProofreadIndex(0);
                setProofreadActive(true);
                // Scroll to first
                const first = matches[0];
                if (first) {
                  const dom = editor.view.domAtPos(first.from);
                  (dom.node as HTMLElement).scrollIntoView?.({ behavior: "smooth", block: "center" });
                }
              } catch { toast.error(t("editor.richText.toolbar.proofreadFailed")); }
              finally { setProofreadLoading(false); }
            }} disabled={proofreadLoading}>
              <IconProofread />
            </Btn>

            {/* Source toggle */}
            <Btn tooltip={showSource ? t("editor.richText.toolbar.visualEditor") : t("editor.richText.toolbar.viewSource")} active={showSource}
              onClick={() => {
                if (!showSource) {
                  // Switch to source: grab current markdown
                  setSourceText((editor.storage as any).markdown.getMarkdown());
                  setShowSource(true);
                } else {
                  // Switch back to visual: defer setContent to avoid flushSync during render.
                  // Uses requestAnimationFrame to push past React's current render+commit cycle.
                  setShowSource(false);
                  requestAnimationFrame(() => {
                    editor.commands.setContent(sourceText);
                    // Second frame: let NodeViews mount before calling onChange
                    requestAnimationFrame(() => {
                      onChange((editor.storage as any).markdown.getMarkdown());
                    });
                  });
                }
              }}>
              <IconCode />
            </Btn>

          </div>
        )}

        {/* ── Context toolbar — image controls ── */}
        {!disabled && editor && toolbarState?.isImage && (
          <div style={{
            display: "flex", alignItems: "center", gap: "2px",
            padding: "0.25rem 0.75rem",
            borderBottom: "1px solid var(--border)",
            backgroundColor: "var(--background)",
            position: "sticky", top: stickyOffset + 49, zIndex: 19,
          }}>
            <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", marginRight: "0.25rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("editor.richText.image.label")}</span>
            <CtxSep />
            <CtxBtn title={t("editor.richText.ctx.floatLeft")} active={toolbarState.imageAlign === "left"}
              onClick={() => editor.chain().focus().updateAttributes("image", { align: "left" }).run()}>
              <IconAlignLeft />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.centerFull")} active={toolbarState.imageAlign === "center"}
              onClick={() => editor.chain().focus().updateAttributes("image", { align: "center" }).run()}>
              <IconAlignCenter />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.floatRight")} active={toolbarState.imageAlign === "right"}
              onClick={() => editor.chain().focus().updateAttributes("image", { align: "right" }).run()}>
              <IconAlignRight />
            </CtxBtn>
            <CtxSep />
            <CtxBtn title={t("editor.richText.ctx.resetWidth")} active={false}
              onClick={() => editor.chain().focus().updateAttributes("image", { width: null }).run()}>
              <IconMaximize />
            </CtxBtn>
            {toolbarState.imageSrc && toolbarState.imageSrc.includes("/uploads/") && (
              <>
                <CtxSep />
                <AIMetadataPopover
                  imageUrl={toolbarState.imageSrc}
                  variant="ctx"
                  currentAlt={toolbarState.imageAlt}
                  docLocale={document.querySelector<HTMLElement>("[data-doc-locale]")?.dataset.docLocale}
                  onApplyAlt={(alt) => {
                    editor.chain().focus().updateAttributes("image", { alt }).run();
                    onChange((editor.storage as any).markdown.getMarkdown());
                  }}
                />
              </>
            )}
          </div>
        )}

        {/* ── Context toolbar — video controls ── */}
        {!disabled && editor && toolbarState?.isVideo && (
          <div style={{
            display: "flex", alignItems: "center", gap: "2px",
            padding: "0.25rem 0.75rem",
            borderBottom: "1px solid var(--border)",
            backgroundColor: "var(--background)",
            position: "sticky", top: stickyOffset + 49, zIndex: 19,
          }}>
            <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", marginRight: "0.25rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("editor.richText.video.label")}</span>
            <CtxSep />
            <CtxBtn title={t("editor.richText.ctx.floatLeft")}   active={toolbarState.videoAlign === "left"}
              onClick={() => editor.chain().focus().updateAttributes("videoEmbed", { align: "left" }).run()}>
              <IconAlignLeft />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.centerFull")} active={toolbarState.videoAlign === "center"}
              onClick={() => editor.chain().focus().updateAttributes("videoEmbed", { align: "center" }).run()}>
              <IconAlignCenter />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.floatRight")}  active={toolbarState.videoAlign === "right"}
              onClick={() => editor.chain().focus().updateAttributes("videoEmbed", { align: "right" }).run()}>
              <IconAlignRight />
            </CtxBtn>
            <CtxSep />
            <CtxBtn title={t("editor.richText.ctx.resetWidth")} active={false}
              onClick={() => editor.chain().focus().updateAttributes("videoEmbed", { width: null }).run()}>
              <IconMaximize />
            </CtxBtn>
          </div>
        )}

        {/* ── Context toolbar — audio controls ── */}
        {!disabled && editor && toolbarState?.isAudio && (
          <div style={{
            display: "flex", alignItems: "center", gap: "2px",
            padding: "0.25rem 0.75rem",
            borderBottom: "1px solid var(--border)",
            backgroundColor: "var(--background)",
            position: "sticky", top: stickyOffset + 49, zIndex: 19,
          }}>
            <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", marginRight: "0.25rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("editor.richText.audio.label")}</span>
            <CtxSep />
            <CtxBtn title={t("editor.richText.toolbar.alignLeft")}   active={toolbarState.audioAlign === "left"}
              onClick={() => editor.chain().focus().updateAttributes("audioEmbed", { align: "left" }).run()}>
              <IconAlignLeft />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.center")} active={toolbarState.audioAlign === "center"}
              onClick={() => editor.chain().focus().updateAttributes("audioEmbed", { align: "center" }).run()}>
              <IconAlignCenter />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.toolbar.alignRight")}  active={toolbarState.audioAlign === "right"}
              onClick={() => editor.chain().focus().updateAttributes("audioEmbed", { align: "right" }).run()}>
              <IconAlignRight />
            </CtxBtn>
          </div>
        )}

        {/* ── Context toolbar — interactive controls (same pattern as Image) ── */}
        {!disabled && editor && toolbarState?.isInteractive && (
          <div style={{
            display: "flex", alignItems: "center", gap: "2px",
            padding: "0.25rem 0.75rem",
            borderBottom: "1px solid var(--border)",
            backgroundColor: "var(--background)",
            position: "sticky", top: stickyOffset + 49, zIndex: 19,
          }}>
            <span style={{ fontSize: "0.7rem", color: "var(--brand)", marginRight: "0.25rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("editor.richText.interactive.label")}</span>
            <CtxSep />
            <CtxBtn title={t("editor.richText.ctx.floatLeft")} active={toolbarState.interactiveAlign === "left"}
              onClick={() => editor.chain().focus().updateAttributes("interactiveEmbed", { align: "left" }).run()}>
              <IconAlignLeft />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.centerFull")} active={toolbarState.interactiveAlign === "center" || toolbarState.interactiveAlign === ""}
              onClick={() => editor.chain().focus().updateAttributes("interactiveEmbed", { align: "center", width: null }).run()}>
              <IconAlignCenter />
            </CtxBtn>
            <CtxBtn title={t("editor.richText.ctx.floatRight")} active={toolbarState.interactiveAlign === "right"}
              onClick={() => editor.chain().focus().updateAttributes("interactiveEmbed", { align: "right" }).run()}>
              <IconAlignRight />
            </CtxBtn>
            <CtxSep />
            <CtxBtn title={t("editor.richText.ctx.resetWidth")} active={false}
              onClick={() => editor.chain().focus().updateAttributes("interactiveEmbed", { width: null }).run()}>
              <IconMaximize />
            </CtxBtn>
          </div>
        )}

        {/* ── Context toolbar — callout controls ── */}
        {!disabled && editor && toolbarState?.isCallout && (
          <div style={{
            display: "flex", alignItems: "center", gap: "2px",
            padding: "0.25rem 0.75rem",
            borderBottom: "1px solid var(--border)",
            backgroundColor: "var(--background)",
            position: "sticky", top: stickyOffset + 49, zIndex: 19,
          }}>
            <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", marginRight: "0.25rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.06em" }}>{t("editor.richText.callout.label")}</span>
            <CtxSep />
            <CtxBtn title={t("editor.richText.callout.info")} active={toolbarState.calloutVariant === "info"}
              onClick={() => editor.chain().focus().updateAttributes("callout", { variant: "info" }).run()}>
              <span style={{ fontSize: "0.7rem", fontWeight: 600 }}>{t("editor.richText.callout.info")}</span>
            </CtxBtn>
            <CtxBtn title={t("editor.richText.callout.warning")} active={toolbarState.calloutVariant === "warning"}
              onClick={() => editor.chain().focus().updateAttributes("callout", { variant: "warning" }).run()}>
              <span style={{ fontSize: "0.7rem", fontWeight: 600 }}>{t("editor.richText.callout.warn")}</span>
            </CtxBtn>
            <CtxBtn title={t("editor.richText.callout.tip")} active={toolbarState.calloutVariant === "tip"}
              onClick={() => editor.chain().focus().updateAttributes("callout", { variant: "tip" }).run()}>
              <span style={{ fontSize: "0.7rem", fontWeight: 600 }}>{t("editor.richText.callout.tip")}</span>
            </CtxBtn>
          </div>
        )}

        {/* ── Body ── */}
        {/* Source textarea and visual editor are both mounted — toggled via CSS.
            This prevents EditorContent (and its React NodeViews) from unmounting
            and remounting, which triggers flushSync warnings in React 19 + TipTap v3. */}
        <textarea
          data-testid="source-editor-textarea"
          value={sourceText}
          onChange={(e) => setSourceText(e.target.value)}
          spellCheck={false}
          style={{
            display: showSource ? "block" : "none",
            width: "100%",
            minHeight: "300px",
            padding: "1rem",
            fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, monospace",
            fontSize: "0.8rem",
            lineHeight: "1.6",
            color: "var(--foreground)",
            backgroundColor: "var(--background)",
            border: "none",
            outline: "none",
            resize: "vertical",
            tabSize: 2,
          }}
        />
        <div
          className="rte-body"
          style={{
            display: showSource ? "none" : undefined,
            ...(zoom !== 100 ? { zoom: zoom / 100 } : {}),
          }}
        >
          <EditorContent editor={editor} />
          {editor && canUse("ai") && <AIBubbleMenu editor={editor} />}
        </div>

        {/* ── F109 Proofread correction toolbar ── */}
        {proofreadActive && proofreadMatches.length > 0 && editor && (() => {
          const current = proofreadMatches[proofreadIndex];
          const scrollTo = (m: ProofreadMatch) => {
            try {
              const dom = editor.view.domAtPos(m.from);
              (dom.node as HTMLElement).scrollIntoView?.({ behavior: "smooth", block: "center" });
            } catch { /* pos may be stale */ }
          };
          const navigate = (dir: -1 | 1) => {
            const next = (proofreadIndex + dir + proofreadMatches.length) % proofreadMatches.length;
            setProofreadIndex(next);
            const m = proofreadMatches[next];
            editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "activate", id: m.id }));
            scrollTo(m);
          };
          const accept = (match: ProofreadMatch) => {
            editor.chain().focus().command(({ tr }) => {
              tr.replaceWith(match.from, match.to, editor.schema.text(match.suggestion));
              tr.setMeta(proofreadKey, { type: "remove", id: match.id });
              return true;
            }).run();
            const remaining = proofreadMatches.filter(m => m.id !== match.id);
            setProofreadMatches(remaining);
            if (remaining.length === 0) { setProofreadActive(false); setProofreadIndex(0); return; }
            const nextIdx = Math.min(proofreadIndex, remaining.length - 1);
            setProofreadIndex(nextIdx);
            editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "activate", id: remaining[nextIdx].id }));
          };
          const reject = (match: ProofreadMatch) => {
            editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "remove", id: match.id }));
            const remaining = proofreadMatches.filter(m => m.id !== match.id);
            setProofreadMatches(remaining);
            if (remaining.length === 0) { setProofreadActive(false); setProofreadIndex(0); return; }
            const nextIdx = Math.min(proofreadIndex, remaining.length - 1);
            setProofreadIndex(nextIdx);
            editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "activate", id: remaining[nextIdx].id }));
          };
          const acceptAll = () => {
            // Apply from end to start to preserve positions
            const sorted = [...proofreadMatches].sort((a, b) => b.from - a.from);
            editor.chain().focus().command(({ tr }) => {
              for (const m of sorted) tr.replaceWith(m.from, m.to, editor.schema.text(m.suggestion));
              tr.setMeta(proofreadKey, { type: "clear" });
              return true;
            }).run();
            setProofreadMatches([]);
            setProofreadActive(false);
            setProofreadIndex(0);
          };
          const rejectAll = () => {
            editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "clear" }));
            setProofreadMatches([]);
            setProofreadActive(false);
            setProofreadIndex(0);
          };
          const close = () => {
            editor.view.dispatch(editor.state.tr.setMeta(proofreadKey, { type: "clear" }));
            setProofreadActive(false);
            setProofreadMatches([]);
            setProofreadIndex(0);
          };
          const btnStyle: React.CSSProperties = {
            fontSize: "0.7rem", padding: "0.25rem 0.5rem", borderRadius: "4px",
            border: "1px solid var(--border)", background: "transparent",
            color: "var(--foreground)", cursor: "pointer", whiteSpace: "nowrap",
          };
          return (
            <div style={{
              display: "flex", alignItems: "center", gap: "0.5rem", padding: "0.375rem 0.75rem",
              borderTop: "1px solid var(--border)", backgroundColor: "var(--background)",
              borderRadius: "0 0 0.5rem 0.5rem", flexWrap: "wrap",
              position: "sticky", bottom: 0, zIndex: 20,
            }}>
              <button data-testid="proofread-reject-all-button" type="button" style={{ ...btnStyle, color: "var(--destructive)" }} onClick={rejectAll}>{t("editor.richText.proofread.rejectAll")}</button>
              <button data-testid="proofread-accept-all-button" type="button" style={{ ...btnStyle, color: "#4ade80" }} onClick={acceptAll}>{t("editor.richText.proofread.acceptAll")}</button>

              <div style={{ display: "flex", alignItems: "center", gap: "0.25rem", margin: "0 0.25rem" }}>
                <button data-testid="proofread-prev-button" type="button" style={{ ...btnStyle, padding: "0.25rem 0.375rem" }} onClick={() => navigate(-1)}>←</button>
                <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", minWidth: "3rem", textAlign: "center" }}>
                  {proofreadIndex + 1} / {proofreadMatches.length}
                </span>
                <button data-testid="proofread-next-button" type="button" style={{ ...btnStyle, padding: "0.25rem 0.375rem" }} onClick={() => navigate(1)}>→</button>
              </div>

              {current && (
                <span style={{ fontSize: "0.75rem", color: "var(--muted-foreground)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  title={`${current.type}: ${current.reason}`}>
                  <span style={{ color: "#f87171", fontWeight: 500 }}>{current.original}</span>
                  {" → "}
                  <span style={{ color: "#4ade80", fontWeight: 500 }}>{current.suggestion}</span>
                  {" — "}{current.reason}
                </span>
              )}

              {current && (
                <div style={{ display: "flex", gap: "0.25rem", marginLeft: "auto" }}>
                  <button data-testid="proofread-reject-button" type="button" style={{ ...btnStyle, color: "var(--destructive)" }} onClick={() => reject(current)}>{t("editor.richText.proofread.reject")}</button>
                  <button data-testid="proofread-accept-button" type="button" style={{ ...btnStyle, color: "#4ade80", borderColor: "#4ade80" }} onClick={() => accept(current)}>{t("editor.richText.proofread.accept")}</button>
                </div>
              )}

              <button data-testid="proofread-close-button" type="button" style={{ ...btnStyle, padding: "0.25rem 0.375rem", marginLeft: current ? "0" : "auto" }} onClick={close} title={t("editor.richText.toolbar.closeProofread")}>✕</button>
            </div>
          );
        })()}
      </div>

      {/* ── Interactive Picker dialog ── */}
      {showInteractivePicker && (() => {
        const filtered = intSearch.trim()
          ? availableInteractives.filter(i =>
              i.title.toLowerCase().includes(intSearch.toLowerCase()) ||
              i.id.toLowerCase().includes(intSearch.toLowerCase())
            )
          : availableInteractives;
        return (
          <div style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
            onMouseDown={() => setShowInteractivePicker(false)}>
            <div onMouseDown={(e) => e.stopPropagation()} style={{
              width: "100%", maxWidth: "480px", maxHeight: "70vh",
              backgroundColor: "var(--card)", border: "1px solid var(--border)",
              borderRadius: "1rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)",
              display: "flex", flexDirection: "column", overflow: "hidden",
            }}>
              {/* Header */}
              <div style={{ padding: "1rem 1.25rem", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "0.95rem", fontWeight: 600, color: "var(--foreground)" }}>{t("editor.richText.interactive.insertTitle")}</span>
                <button data-testid="interactive-picker-close-button" type="button" onClick={() => setShowInteractivePicker(false)}
                  style={{ width: "24px", height: "24px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", color: "var(--muted-foreground)", fontSize: "1.1rem", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
              </div>
              {/* Search */}
              <div style={{ padding: "0.75rem 1.25rem", borderBottom: "1px solid var(--border)" }}>
                <input
                  data-testid="interactive-picker-search-input"
                  type="text"
                  value={intSearch}
                  onChange={(e) => setIntSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setShowInteractivePicker(false); } }}
                  placeholder={t("editor.richText.interactive.search")}
                  autoFocus
                  style={{
                    width: "100%", padding: "0.4rem 0.625rem", borderRadius: "6px",
                    border: "1px solid var(--border)", background: "var(--background)",
                    color: "var(--foreground)", fontSize: "0.85rem", outline: "none",
                  }}
                />
              </div>
              {/* List */}
              <div style={{ flex: 1, overflow: "auto", padding: "0.75rem", display: "flex", flexDirection: "column", gap: "0.5rem" }}>
                {interactivesLoading && (
                  <p style={{ fontSize: "0.875rem", color: "var(--muted-foreground)", padding: "1rem 0", textAlign: "center" }}>{t("editor.richText.loading")}</p>
                )}
                {!interactivesLoading && filtered.length === 0 && (
                  <p style={{ fontSize: "0.875rem", color: "var(--muted-foreground)", padding: "1rem 0", textAlign: "center" }}>
                    {intSearch ? t("editor.richText.interactive.noneMatching", { query: intSearch }) : t("editor.richText.interactive.none")}
                  </p>
                )}
                {filtered.map(item => (
                  <button
                    data-testid={`interactive-picker-item-${item.id}`}
                    key={item.id}
                    type="button"
                    onClick={() => {
                      editor?.chain().focus().insertContent({ type: "interactiveEmbed", attrs: { interactiveId: item.id, title: item.title } }).run();
                      setShowInteractivePicker(false);
                      setIntSearch("");
                    }}
                    style={{
                      display: "flex", alignItems: "center", gap: "0.75rem", padding: "0.75rem 1rem",
                      borderRadius: "0.625rem", border: "1px solid var(--border)", backgroundColor: "transparent",
                      cursor: "pointer", textAlign: "left", transition: "border-color 120ms, background 120ms",
                    }}
                    onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.05)"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--brand)"; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; }}
                  >
                    <span style={{ fontSize: "1.25rem", flexShrink: 0, color: "var(--brand)" }}>⚡</span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--foreground)", margin: 0 }}>{item.title}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Snippet picker ── */}
      {showSnippetPicker && (() => {
        const filtered = snippetSearch.trim()
          ? availableSnippets.filter(s =>
              s.title.toLowerCase().includes(snippetSearch.toLowerCase()) ||
              s.slug.toLowerCase().includes(snippetSearch.toLowerCase()))
          : availableSnippets;
        return (
          <div style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
            onMouseDown={() => setShowSnippetPicker(false)}>
            <div onMouseDown={(e) => e.stopPropagation()} style={{
              width: "100%", maxWidth: "480px", maxHeight: "28rem",
              backgroundColor: "var(--card)", border: "1px solid var(--border)",
              borderRadius: "1rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)",
              display: "flex", flexDirection: "column", overflow: "hidden",
            }}>
              {/* Header */}
              <div style={{ padding: "1rem 1.25rem 0.75rem", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <Braces style={{ width: 16, height: 16, color: "var(--brand)" }} />
                  <span style={{ fontSize: "0.95rem", fontWeight: 600 }}>{t("editor.richText.snippet.insertTitle")}</span>
                </div>
                <button data-testid="snippet-picker-close-button" type="button" onClick={() => setShowSnippetPicker(false)}
                  style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted-foreground)", fontSize: "1.1rem" }}>×</button>
              </div>
              {/* Search */}
              <div style={{ padding: "0 1.25rem 0.5rem" }}>
                <input data-testid="snippet-picker-search-input" type="text" value={snippetSearch} onChange={(e) => setSnippetSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setShowSnippetPicker(false); } }}
                  placeholder={t("editor.richText.snippet.search")} autoFocus
                  style={{
                    width: "100%", padding: "0.4rem 0.625rem", borderRadius: "6px",
                    border: "1px solid var(--border)", background: "var(--background)",
                    color: "var(--foreground)", fontSize: "0.85rem", outline: "none",
                  }}
                />
              </div>
              {/* List */}
              <div style={{ flex: 1, overflow: "auto", padding: "0.5rem 1.25rem 1rem", display: "flex", flexDirection: "column", gap: "0.4rem" }}>
                {snippetsLoading && (
                  <p style={{ fontSize: "0.85rem", color: "var(--muted-foreground)", padding: "1rem 0", textAlign: "center" }}>{t("editor.richText.loading")}</p>
                )}
                {!snippetsLoading && filtered.length === 0 && (
                  <p style={{ fontSize: "0.85rem", color: "var(--muted-foreground)", padding: "1rem 0", textAlign: "center" }}>
                    {snippetSearch ? t("editor.richText.snippet.noneMatching", { query: snippetSearch }) : t("editor.richText.snippet.none")}
                  </p>
                )}
                {filtered.map(item => (
                  <button
                    data-testid={`snippet-picker-item-${item.slug}`}
                    key={item.slug}
                    type="button"
                    onClick={() => {
                      editor?.chain().focus().insertContent({ type: "snippetEmbed", attrs: { slug: item.slug, title: item.title, lang: item.lang, code: item.code } }).run();
                      setShowSnippetPicker(false);
                      setSnippetSearch("");
                    }}
                    style={{
                      display: "flex", alignItems: "center", gap: "0.6rem", padding: "0.6rem 0.75rem",
                      borderRadius: "8px", border: "1px solid var(--border)", backgroundColor: "transparent",
                      cursor: "pointer", textAlign: "left", transition: "border-color 120ms, background 120ms",
                    }}
                    onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.05)"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--brand)"; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; }}
                  >
                    <Code2 style={{ width: 16, height: 16, color: "var(--brand)", flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontSize: "0.82rem", fontWeight: 500, color: "var(--foreground)", margin: 0 }}>{item.title || item.slug}</p>
                      <p style={{ fontSize: "0.68rem", color: "var(--muted-foreground)", margin: 0, fontFamily: "monospace" }}>
                        {item.slug}{item.lang ? ` · ${item.lang}` : ""}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── SVG picker ── */}
      {showSvgPicker && (() => {
        const filtered = svgSearch.trim()
          ? availableSvgs.filter(s =>
              s.slug.toLowerCase().includes(svgSearch.toLowerCase()) ||
              s.name.toLowerCase().includes(svgSearch.toLowerCase()))
          : availableSvgs;
        return (
          <div style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
            onMouseDown={() => setShowSvgPicker(false)}>
            <div onMouseDown={(e) => e.stopPropagation()} style={{
              width: "100%", maxWidth: "540px", maxHeight: "32rem",
              backgroundColor: "var(--card)", border: "1px solid var(--border)",
              borderRadius: "1rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)",
              display: "flex", flexDirection: "column", overflow: "hidden",
            }}>
              <div style={{ padding: "1rem 1.25rem 0.75rem", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                  <Shapes style={{ width: 16, height: 16, color: "var(--brand)" }} />
                  <span style={{ fontSize: "0.95rem", fontWeight: 600 }}>{t("editor.richText.toolbar.insertSvg")}</span>
                </div>
                <button data-testid="svg-picker-close-button" type="button" onClick={() => setShowSvgPicker(false)}
                  style={{ background: "none", border: "none", cursor: "pointer", color: "var(--muted-foreground)", fontSize: "1.1rem" }}>×</button>
              </div>
              <div style={{ padding: "0 1.25rem 0.5rem" }}>
                <input data-testid="svg-picker-search-input" type="text" value={svgSearch} onChange={(e) => setSvgSearch(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setShowSvgPicker(false); } }}
                  placeholder={t("editor.richText.svg.search")} autoFocus
                  style={{
                    width: "100%", padding: "0.4rem 0.625rem", borderRadius: "6px",
                    border: "1px solid var(--border)", background: "var(--background)",
                    color: "var(--foreground)", fontSize: "0.85rem", outline: "none",
                  }}
                />
              </div>
              <div style={{ flex: 1, overflow: "auto", padding: "0.5rem 1.25rem 1rem", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: "0.5rem" }}>
                {svgsLoading && (
                  <p style={{ gridColumn: "1/-1", fontSize: "0.85rem", color: "var(--muted-foreground)", padding: "1rem 0", textAlign: "center" }}>{t("editor.richText.loading")}</p>
                )}
                {!svgsLoading && filtered.length === 0 && (
                  <p style={{ gridColumn: "1/-1", fontSize: "0.85rem", color: "var(--muted-foreground)", padding: "1rem 0", textAlign: "center" }}>
                    {svgSearch ? t("editor.richText.svg.noneMatching", { query: svgSearch }) : t("editor.richText.svg.none")}
                  </p>
                )}
                {filtered.map(item => (
                  <button
                    data-testid={`svg-picker-item-${item.slug}`}
                    key={item.name}
                    type="button"
                    onClick={() => {
                      editor?.chain().focus().insertContent({ type: "svgEmbed", attrs: { slug: item.slug, src: item.src, caption: "" } }).run();
                      setShowSvgPicker(false);
                      setSvgSearch("");
                    }}
                    style={{
                      display: "flex", flexDirection: "column", alignItems: "center", gap: "0.375rem",
                      padding: "0.5rem", borderRadius: "8px", border: "1px solid var(--border)",
                      backgroundColor: "transparent", cursor: "pointer", textAlign: "center",
                      transition: "border-color 120ms, background 120ms",
                    }}
                    onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.05)"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--brand)"; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; }}
                  >
                    <div style={{ width: "100%", aspectRatio: "1", background: "var(--background)", borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center", padding: "0.25rem" }}>
                      <img src={item.src} alt={item.slug} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} />
                    </div>
                    <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", fontFamily: "monospace", wordBreak: "break-all", lineHeight: 1.3 }}>
                      {item.slug}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Video URL dialog ── */}
      {showVideoDialog && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
          onMouseDown={() => setShowVideoDialog(false)}>
          <div onMouseDown={(e) => e.stopPropagation()} style={{
            width: "100%", maxWidth: "420px",
            backgroundColor: "var(--card)", border: "1px solid var(--border)",
            borderRadius: "1rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)",
            display: "flex", flexDirection: "column", gap: "0.875rem", padding: "1.5rem",
          }}>
            <span style={{ fontSize: "0.95rem", fontWeight: 600 }}>{t("editor.richText.videoDialog.title")}</span>
            <input
              data-testid="video-dialog-url-input"
              type="url"
              value={videoUrl}
              onChange={(e) => setVideoUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setShowVideoDialog(false);
                if (e.key === "Enter" && videoUrl.trim()) {
                  editor?.chain().focus().insertContent({ type: "videoEmbed", attrs: { url: videoUrl.trim() } }).run();
                  setShowVideoDialog(false);
                }
              }}
              placeholder={t("editor.richText.video.urlPlaceholder")}
              autoFocus
              style={{
                width: "100%", padding: "0.5rem 0.75rem", borderRadius: "8px",
                border: "1px solid var(--border)", background: "var(--background)",
                color: "var(--foreground)", fontSize: "0.875rem", outline: "none",
              }}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "0.5rem" }}>
              <button data-testid="video-dialog-cancel-button" type="button" onClick={() => setShowVideoDialog(false)}
                style={{ padding: "0.4rem 0.875rem", borderRadius: "6px", border: "1px solid var(--border)", background: "transparent", color: "var(--foreground)", fontSize: "0.8rem", cursor: "pointer" }}>
                {t("editor.richText.cancel")}
              </button>
              <button data-testid="video-dialog-insert-button" type="button" disabled={!videoUrl.trim()} onClick={() => {
                editor?.chain().focus().insertContent({ type: "videoEmbed", attrs: { url: videoUrl.trim() } }).run();
                setShowVideoDialog(false);
              }}
                style={{ padding: "0.4rem 0.875rem", borderRadius: "6px", border: "none", background: videoUrl.trim() ? "var(--primary)" : "var(--muted)", color: videoUrl.trim() ? "var(--primary-foreground)" : "var(--muted-foreground)", fontSize: "0.8rem", cursor: videoUrl.trim() ? "pointer" : "not-allowed" }}>
                {t("editor.richText.insert")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Block Picker dialog ── */}
      {blockPickerOpen && (() => {
        const filtered = blockSearch.trim()
          ? availableBlocks.filter(b =>
              b.label.toLowerCase().includes(blockSearch.toLowerCase()) ||
              b.slug.toLowerCase().includes(blockSearch.toLowerCase()) ||
              b.blockType.toLowerCase().includes(blockSearch.toLowerCase())
            )
          : availableBlocks;
        return (
          <div
            style={{ position: "fixed", inset: 0, zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
            onMouseDown={(e) => { if (e.target === e.currentTarget) closeBlockPicker(); }}
          >
            <div style={{ backgroundColor: "var(--card)", border: "1px solid var(--border)", borderRadius: "1rem", padding: "1.5rem", width: "460px", maxHeight: "70vh", display: "flex", flexDirection: "column", gap: "0.875rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)" }}>

              {/* Header */}
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <p style={{ fontSize: "0.75rem", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--muted-foreground)" }}>
                  {replacePos !== null ? t("editor.richText.blocks.replaceTitle") : t("editor.richText.blocks.insertTitle")}
                </p>
                <button data-testid="block-picker-close-button" type="button" onClick={closeBlockPicker} style={{ background: "none", border: "none", color: "var(--muted-foreground)", cursor: "pointer", fontSize: "1.2rem", lineHeight: 1 }}>×</button>
              </div>

              {/* Search */}
              <input
                data-testid="block-picker-search-input"
                autoFocus
                type="text"
                placeholder={t("editor.richText.blocks.search")}
                value={blockSearch}
                onChange={e => setBlockSearch(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Escape") closeBlockPicker();
                  if (e.key === "Enter" && filtered.length === 1) insertBlock(filtered[0].slug, filtered[0].label);
                }}
                style={{
                  width: "100%", padding: "0.5rem 0.75rem", borderRadius: "0.5rem",
                  border: "1px solid var(--input)", backgroundColor: "var(--background)",
                  color: "var(--foreground)", fontSize: "0.875rem", outline: "none",
                  boxSizing: "border-box",
                }}
              />

              {/* List */}
              <div style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: "0.375rem", flex: 1 }}>
                {blocksLoading && (
                  <p style={{ fontSize: "0.875rem", color: "var(--muted-foreground)", padding: "1rem 0" }}>{t("editor.richText.blocks.loading")}</p>
                )}
                {!blocksLoading && filtered.length === 0 && (
                  <p style={{ fontSize: "0.875rem", color: "var(--muted-foreground)", padding: "1rem 0" }}>
                    {availableBlocks.length === 0
                      ? (() => { const [before, after] = t("editor.richText.blocks.noneCreate", { place: "\u0001" }).split("\u0001"); return <>{before}<strong>{t("editor.richText.blocks.contentBlocks")}</strong>{after}</>; })()
                      : t("editor.richText.blocks.noneMatch")}
                  </p>
                )}
                {filtered.map(block => (
                  <button
                    data-testid={`block-picker-item-${block.slug}`}
                    key={block.slug}
                    type="button"
                    onClick={() => insertBlock(block.slug, block.label)}
                    style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.75rem 1rem", borderRadius: "0.625rem", border: "1px solid var(--border)", backgroundColor: "transparent", cursor: "pointer", textAlign: "left", transition: "border-color 120ms, background 120ms" }}
                    onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.05)"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--primary)"; }}
                    onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border)"; }}
                  >
                    <div>
                      <p style={{ fontSize: "0.875rem", fontWeight: 500, color: "var(--foreground)", marginBottom: "2px" }}>{block.label}</p>
                      <p style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "var(--muted-foreground)" }}>{block.slug} · {block.blockType}</p>
                    </div>
                    {/* i18n-ignore: block shortcode syntax */}
                    <span style={{ fontSize: "0.7rem", fontFamily: "monospace", color: "var(--muted-foreground)", opacity: 0.5, flexShrink: 0, marginLeft: "0.5rem" }}>{`[block:${block.slug}]`}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Image Media Browser ── */}
      {showImageMediaBrowser && (() => {
        const filtered = mediaBrowserItems.filter((item) => {
          if (!mediaBrowserSearch) return true;
          const q = mediaBrowserSearch.toLowerCase();
          const qNoExt = q.replace(/\.[^.]+$/, "");
          if (item.name.toLowerCase().includes(q) || item.name.toLowerCase().includes(qNoExt)) return true;
          // Search AI metadata (caption, alt, tags)
          const ai = mediaBrowserAiMeta[item.name];
          if (ai) {
            if (ai.caption?.toLowerCase().includes(q)) return true;
            if (ai.alt?.toLowerCase().includes(q)) return true;
            if (ai.tags?.some((t) => t.toLowerCase().includes(q))) return true;
          }
          return false;
        });
        return (
          <div
            style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
            onMouseDown={(e) => { if (e.target === e.currentTarget) setShowImageMediaBrowser(false); }}
          >
            <div onMouseDown={(e) => e.stopPropagation()} style={{
              width: "min(640px, 90vw)", height: "70vh",
              backgroundColor: "var(--card)", border: "1px solid var(--border)",
              borderRadius: "1rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)",
              display: "flex", flexDirection: "column", overflow: "hidden",
            }}>
              <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontWeight: 500, fontSize: "0.9rem", display: "flex", alignItems: "center", gap: "0.4rem" }}>
                  <IconImage /> {t("editor.richText.mediaBrowser.selectImage")}
                </span>
                <button data-testid="media-browser-image-close-button" type="button" onClick={() => setShowImageMediaBrowser(false)}
                  style={{ width: "24px", height: "24px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", color: "var(--muted-foreground)", fontSize: "1.1rem", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
              </div>
              <div style={{ padding: "0.5rem 0.75rem", borderBottom: "1px solid var(--border)" }}>
                <input
                  data-testid="media-browser-image-search-input"
                  type="text"
                  value={mediaBrowserSearch}
                  onChange={(e) => { setMediaBrowserSearch(e.target.value); setMediaBrowserPage(1); }}
                  placeholder={t("editor.richText.mediaBrowser.searchImages")}
                  autoFocus
                  style={{
                    width: "100%", padding: "0.35rem 0.5rem", borderRadius: "6px",
                    border: "1px solid var(--border)", background: "var(--background)",
                    color: "var(--foreground)", fontSize: "0.8rem", outline: "none",
                  }}
                />
              </div>
              <div style={{ overflowY: "auto", padding: "0.75rem" }}>
                {mediaBrowserLoading && (
                  <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>{t("editor.richText.loadingMedia")}</div>
                )}
                {!mediaBrowserLoading && mediaBrowserItems.length === 0 && (
                  <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>{t("editor.richText.mediaBrowser.noImages")}</div>
                )}
                {!mediaBrowserLoading && mediaBrowserItems.length > 0 && (() => {
                  if (filtered.length === 0) return (
                    <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>
                      {t("editor.richText.mediaBrowser.noImagesMatch", { query: mediaBrowserSearch })}
                    </div>
                  );
                  const PAGE_SIZE = 50;
                  const visible = filtered.slice(0, mediaBrowserPage * PAGE_SIZE);
                  const hasMore = visible.length < filtered.length;
                  return (
                    <>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))", gap: "0.5rem" }}>
                      {visible.map((item) => (
                        <button
                          data-testid={`media-browser-image-item-${item.name}`}
                          key={item.url}
                          type="button"
                          onClick={() => {
                            // Store relative path — portable across environments
                            let storedUrl = item.url;
                            try { const u = new URL(item.url); storedUrl = u.pathname; } catch { /* already relative */ }
                            editor?.chain().focus().setImage({ src: storedUrl, alt: item.name }).run();
                            tryAutoFillAlt(storedUrl);
                            setShowImageMediaBrowser(false);
                          }}
                          style={{
                            background: "none", border: "1px solid var(--border)",
                            borderRadius: "6px", cursor: "pointer", padding: "0.25rem",
                            display: "flex", flexDirection: "column", alignItems: "center",
                            gap: "0.25rem", overflow: "hidden",
                          }}
                          className="hover:border-primary transition-colors"
                          title={item.name}
                        >
                          <img src={item.url} alt={item.name} loading="lazy"
                            style={{ width: "100%", height: "80px", objectFit: "cover", borderRadius: "4px" }} />
                          <span style={{ fontSize: "0.7rem", color: "var(--muted-foreground)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", width: "100%", textAlign: "center" }}>
                            {item.name}
                          </span>
                        </button>
                      ))}
                    </div>
                    {hasMore && (
                      <button data-testid="media-browser-image-show-more-button" type="button" onClick={() => setMediaBrowserPage((p) => p + 1)}
                        style={{ display: "block", margin: "0.75rem auto 0", padding: "0.4rem 1.25rem", borderRadius: "6px", border: "1px solid var(--border)", background: "transparent", color: "var(--muted-foreground)", fontSize: "0.75rem", cursor: "pointer" }}>
                        {t("editor.richText.mediaBrowser.showMore", { count: filtered.length - visible.length })}
                      </button>
                    )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── Audio Media Browser ── */}
      {showAudioMediaBrowser && (() => {
        const filtered = mediaBrowserItems.filter((item) => {
          if (!mediaBrowserSearch) return true;
          const q = mediaBrowserSearch.toLowerCase();
          const qNoExt = q.replace(/\.[^.]+$/, "");
          return item.name.toLowerCase().includes(q) || item.name.toLowerCase().includes(qNoExt);
        }
        );
        return (
          <div
            style={{ position: "fixed", inset: 0, zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.5)" }}
            onMouseDown={(e) => { if (e.target === e.currentTarget) setShowAudioMediaBrowser(false); }}
          >
            <div onMouseDown={(e) => e.stopPropagation()} style={{
              width: "min(640px, 90vw)", maxHeight: "70vh",
              backgroundColor: "var(--card)", border: "1px solid var(--border)",
              borderRadius: "1rem", boxShadow: "0 24px 48px rgba(0,0,0,0.5)",
              display: "flex", flexDirection: "column", overflow: "hidden",
            }}>
              <div style={{ padding: "0.75rem 1rem", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontWeight: 500, fontSize: "0.9rem", display: "flex", alignItems: "center", gap: "0.4rem" }}>
                  <IconAudio /> {t("editor.richText.mediaBrowser.selectAudio")}
                </span>
                <button data-testid="media-browser-audio-close-button" type="button" onClick={() => setShowAudioMediaBrowser(false)}
                  style={{ width: "24px", height: "24px", borderRadius: "50%", border: "none", background: "transparent", cursor: "pointer", color: "var(--muted-foreground)", fontSize: "1.1rem", display: "flex", alignItems: "center", justifyContent: "center" }}>×</button>
              </div>
              <div style={{ padding: "0.5rem 0.75rem", borderBottom: "1px solid var(--border)" }}>
                <input
                  data-testid="media-browser-audio-search-input"
                  type="text"
                  value={mediaBrowserSearch}
                  onChange={(e) => setMediaBrowserSearch(e.target.value)}
                  placeholder={t("editor.richText.mediaBrowser.searchAudio")}
                  autoFocus
                  style={{
                    width: "100%", padding: "0.35rem 0.5rem", borderRadius: "6px",
                    border: "1px solid var(--border)", background: "var(--background)",
                    color: "var(--foreground)", fontSize: "0.8rem", outline: "none",
                  }}
                />
              </div>
              <div style={{ overflowY: "auto", padding: "0.75rem" }}>
                {mediaBrowserLoading && (
                  <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>{t("editor.richText.loadingMedia")}</div>
                )}
                {!mediaBrowserLoading && mediaBrowserItems.length === 0 && (
                  <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>{t("editor.richText.mediaBrowser.noAudio")}</div>
                )}
                {!mediaBrowserLoading && mediaBrowserItems.length > 0 && (() => {
                  if (filtered.length === 0) return (
                    <div style={{ padding: "2rem", textAlign: "center", fontSize: "0.85rem", color: "var(--muted-foreground)" }}>
                      {t("editor.richText.mediaBrowser.noAudioMatch", { query: mediaBrowserSearch })}
                    </div>
                  );
                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.375rem" }}>
                      {filtered.map((item) => (
                        <button
                          data-testid={`media-browser-audio-item-${item.name}`}
                          key={item.url}
                          type="button"
                          onClick={() => {
                            let storedUrl = item.url;
                            try { const u = new URL(item.url); storedUrl = u.pathname; } catch { /* already relative */ }
                            editor?.chain().focus().insertContent({ type: "audioEmbed", attrs: { src: storedUrl, title: item.name } }).run();
                            setShowAudioMediaBrowser(false);
                          }}
                          style={{
                            display: "flex", alignItems: "center", gap: "0.75rem",
                            padding: "0.5rem 0.75rem", border: "1px solid var(--border)",
                            borderRadius: "8px", background: "transparent",
                            cursor: "pointer", textAlign: "left",
                            transition: "border-color 120ms, background 120ms",
                          }}
                          className="hover:border-primary transition-colors"
                          title={item.name}
                          onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "rgba(255,255,255,0.05)"; }}
                          onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.backgroundColor = "transparent"; }}
                        >
                          <span style={{ fontSize: "1.25rem", flexShrink: 0, color: "var(--muted-foreground)" }}><IconAudio /></span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <p style={{ fontSize: "0.85rem", fontWeight: 500, color: "var(--foreground)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.name}</p>
                            {item.size > 0 && (
                              <p style={{ fontSize: "0.75rem", color: "var(--muted-foreground)", margin: 0 }}>{formatFileSize(item.size)}</p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        );
      })()}
    </TooltipProvider>
  );
}

// Wrap in memo — only re-render when value or disabled actually changes.
// This prevents TipTap/ProseMirror DOM conflicts when unrelated parent state
// (e.g. _fieldMeta AI lock toggle) causes a re-render.
export const RichTextEditor = memo(RichTextEditorInner, (prev, next) =>
  prev.value === next.value && prev.disabled === next.disabled
);
