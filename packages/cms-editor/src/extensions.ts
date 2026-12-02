import type { AnyExtension } from "@tiptap/core";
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
import { ProofreadPlugin } from "./proofread-plugin";
import { TextDragDrop } from "./text-drag-drop";
import { ResizableImage } from "./nodes/image";
import { BlockMarker } from "./nodes/block-marker";
import { VideoEmbed } from "./nodes/video";
import { AudioEmbed } from "./nodes/audio";
import { InteractiveEmbed } from "./nodes/interactive";
import { MapEmbed } from "./nodes/map";
import { FileAttachment } from "./nodes/file";
import { Callout } from "./nodes/callout";
import { SnippetEmbed } from "./nodes/snippet";
import { SvgEmbed } from "./nodes/svg";

/**
 * The exact extension list rich-text-editor.tsx has always run with (lifted verbatim from
 * cms-admin on 2 Dec 2026), as a function so tests can build the SAME editor headlessly.
 */
export function createEditorExtensions({ placeholder }: { placeholder: string }): AnyExtension[] {
  return [
    StarterKit.configure({
      link: false,       // configured separately below
    }),
    Placeholder.configure({ placeholder }),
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
  ];
}
