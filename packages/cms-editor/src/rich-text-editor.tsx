import { memo } from "react";
import { useEditor, EditorContent, useEditorState } from "@tiptap/react";
import { AIBubbleMenu } from "./ai-bubble-menu";
import { useCanUse, useEditorProviders, useNotify, useT } from "./context";
import { requireProvider } from "./providers";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "prosemirror-state";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import TipTapLink from "@tiptap/extension-link";
import { Table, TableRow, TableCell, TableHeader } from "@tiptap/extension-table";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import TextAlign from "@tiptap/extension-text-align";
import Highlight from "@tiptap/extension-highlight";
import Color from "@tiptap/extension-color";
import { TextStyle } from "@tiptap/extension-text-style";
import { Markdown } from "tiptap-markdown";
import { useEffect, useState, useRef, useCallback } from "react";
import { cn } from "./cn";
import { sanitizeWordPasteHtml } from "./paste-sanitizer";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./tooltip";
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
} from "./icons";
import { Image as LucideImage, Zap, MessageSquareWarning, Code2, ChevronDown, Braces, Shapes, RemoveFormatting } from "lucide-react";
import { ProofreadPlugin, proofreadKey, textOffsetToPos } from "./proofread-plugin";
import type { ProofreadMatch } from "./proofread-plugin";
import { TextDragDrop } from "./text-drag-drop";
import { ResizableImage } from "./nodes/image";
import { BlockMarker } from "./nodes/block-marker";
import { VideoEmbed } from "./nodes/video";
import { AudioEmbed } from "./nodes/audio";
import { InteractiveEmbed } from "./nodes/interactive";
import { MapEmbed } from "./nodes/map";
import { FileAttachment, formatFileSize } from "./nodes/file";
import { Callout } from "./nodes/callout";
import { SnippetEmbed } from "./nodes/snippet";
import { SvgEmbed } from "./nodes/svg";
import { Btn, Sep } from "./ui/toolbar";
import { CtxBtn, CtxSep } from "./ui/shared";
import { LinkPopup } from "./link-popup";
import { createEditorExtensions } from "./extensions";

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
  const canUse = useCanUse();
  const providers = useEditorProviders();
  const notify = useNotify();

  const editor = useEditor({
    immediatelyRender: false,
    shouldRerenderOnTransaction: false,
    extensions: createEditorExtensions({ placeholder: t("editor.richText.placeholder") }),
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
      const snippets = providers.snippets;
      if (!snippets) return; // no provider: the snippet tool stays hidden
      snippets.list().then((data) => {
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
    Promise.resolve().then(() => requireProvider(providers, "snippets").list()).then((data) => {
      setAvailableSnippets(data.snippets ?? []);
    }).catch((e) => notify.error(e instanceof Error ? e.message : String(e))).finally(() => setSnippetsLoading(false));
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
    Promise.resolve().then(() => requireProvider(providers, "media").list())
      .then((items) => {
        // Filter out WebP variants (e.g. hero-400w.webp) — only show originals
        setMediaBrowserItems(items.filter((i) => i.isImage && !/-\d+w\.webp$/i.test(i.name)));
      })
      .catch((e) => { setMediaBrowserItems([]); notify.error(e instanceof Error ? e.message : String(e)); })
      .finally(() => setMediaBrowserLoading(false));
    // Also fetch AI metadata for search (optional provider)
    providers.aiMedia?.analyzed()
      .then((meta) => {
        if (meta) setMediaBrowserAiMeta(meta as typeof mediaBrowserAiMeta);
      })
      .catch(() => {});
  }

  function openAudioMediaBrowser() {
    setShowAudioPicker(false);
    setShowAudioMediaBrowser(true);
    setMediaBrowserLoading(true);
    setMediaBrowserSearch("");
    Promise.resolve().then(() => requireProvider(providers, "media").list())
      .then((items) => {
        setMediaBrowserItems(items.filter((i) => i.mediaType === "audio"));
      })
      .catch((e) => { setMediaBrowserItems([]); notify.error(e instanceof Error ? e.message : String(e)); })
      .finally(() => setMediaBrowserLoading(false));
  }

  /** Try to auto-fill alt text from AI metadata for a just-inserted image.
   *  Picks per-locale alt when available (reads doc locale from closest form context). */
  const tryAutoFillAlt = useCallback((imageUrl: string) => {
    if (!editor) return;
    const aiMedia = providers.aiMedia;
    if (!aiMedia) return; // optional: no AI media provider, no auto alt text
    aiMedia.meta(imageUrl)
      .then((data) => {
        if (!data) return;
        // Pick best alt: per-locale > legacy single field
        // The document's locale comes from the host (cms-admin: the form's data-doc-locale attribute)
        const docLocale = providers.getDocLocale?.();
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
      const { url } = await requireProvider(providers, "media").upload(file);
      editor?.chain().focus().setImage({ src: url, alt: file.name }).run();
      tryAutoFillAlt(url);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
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
    const blocks = providers.blocks;
    if (!blocks) return; // no provider: no block library
    blocks.list()
      .then((docs) => {
        const labelMap: Record<string, string> = Object.fromEntries(
          docs.map(d => [d.slug, d.label ?? d.slug])
        );
        setAvailableBlocks(docs.map(d => ({
          slug: d.slug,
          label: d.label ?? d.slug,
          blockType: d.blockType ?? "unknown",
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
                    let url: string;
                    try {
                      ({ url } = await requireProvider(providers, "media").upload(f, { folder: "audio" }));
                    } catch (err) {
                      notify.error(err instanceof Error ? err.message : String(err));
                      return;
                    }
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
              Promise.resolve().then(() => requireProvider(providers, "interactives").list())
                .then((items) => setAvailableInteractives(items))
                .catch((e) => { setAvailableInteractives([]); notify.error(e instanceof Error ? e.message : String(e)); })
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
              Promise.resolve().then(() => requireProvider(providers, "media").list())
                .then((items) => {
                  setAvailableSvgs(items
                    .filter((i) => (i.mediaType === "svg") || /\.svg$/i.test(i.name ?? ""))
                    .map((i) => ({
                      slug: (i.name ?? "").replace(/\.svg$/i, ""),
                      src: i.url ?? `/uploads/${i.name}`,
                      name: i.name ?? "",
                    })));
                })
                .catch((e) => { setAvailableSvgs([]); notify.error(e instanceof Error ? e.message : String(e)); })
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
                const data = await requireProvider(providers, "proofread").proofread(text);
                const corrections = data.corrections ?? [];
                if (corrections.length === 0) {
                  notify.success(t("editor.richText.proofread.noErrors", { language: data.language ?? "" }));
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
              } catch (e) { notify.error(e instanceof Error && e.message ? e.message : t("editor.richText.toolbar.proofreadFailed")); }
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
                {providers.renderImageAiMetadata?.({
                  imageUrl: toolbarState.imageSrc,
                  currentAlt: toolbarState.imageAlt,
                  docLocale: providers.getDocLocale?.(),
                  onApplyAlt: (alt) => {
                    editor.chain().focus().updateAttributes("image", { alt }).run();
                    onChange((editor.storage as any).markdown.getMarkdown());
                  },
                })}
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

