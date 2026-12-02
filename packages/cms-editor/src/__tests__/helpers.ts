import { Editor, type AnyExtension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";

/**
 * Load `markdown` into a headless editor with the cms settings (`html: true`, same as
 * cms-admin's rich-text-editor.tsx) plus the node under test, and write it straight back.
 * Needs a DOM: the test file declares `@vitest-environment happy-dom`.
 */
export function roundTrip(markdown: string, extensions: AnyExtension[]): string {
  const editor = new Editor({
    extensions: [StarterKit, Markdown.configure({ html: true, transformPastedText: true }), ...extensions],
    content: markdown,
  });
  try {
    return (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
  } finally {
    editor.destroy();
  }
}

/** Top-level node type names after loading `markdown` — proves the node really parsed (a plain paragraph would also round-trip). */
export function topLevelTypes(markdown: string, extensions: AnyExtension[]): string[] {
  const editor = new Editor({
    extensions: [StarterKit, Markdown.configure({ html: true, transformPastedText: true }), ...extensions],
    content: markdown,
  });
  try {
    return editor.getJSON().content?.map((n) => n.type ?? "") ?? [];
  } finally {
    editor.destroy();
  }
}

import { createEditorExtensions } from "../extensions";

/** Load + save with the editor's REAL extension list (same as cms-admin's rich-text-editor.tsx). */
export function roundTripFull(markdown: string): string {
  const editor = new Editor({ extensions: createEditorExtensions({ placeholder: "" }), content: markdown });
  try {
    return (editor.storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
  } finally {
    editor.destroy();
  }
}
