import { act, createElement, Profiler, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Editor } from "@tiptap/core";
import { EditorProvider } from "../context";
import type { EditorProviders } from "../providers";
import { RichTextEditor } from "../rich-text-editor";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export interface Mounted {
  container: HTMLElement;
  root: Root;
  commits: { count: number };
  editor(): Editor;
  rerender(el: ReactElement): Promise<void>;
  unmount(): Promise<void>;
}

/** Mount `RichTextEditor` in happy-dom and wait until TipTap has created its editor. */
export async function mountEditor(
  props: { value: string; onChange?: (v: unknown) => void; docKey?: string },
  providers: EditorProviders = {},
): Promise<Mounted> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const commits = { count: 0 };
  const tree = (p: typeof props) =>
    createElement(
      EditorProvider,
      { providers, children: createElement(Profiler, { id: "rte", onRender: () => { commits.count++; } },
        createElement(RichTextEditor, { key: p.docKey ?? "doc", value: p.value, onChange: p.onChange ?? (() => {}) })) },
    );
  await act(async () => { root.render(tree(props)); });
  await settle();
  return {
    container, root, commits,
    editor: () => (container.querySelector(".ProseMirror") as unknown as { editor: Editor }).editor,
    async rerender(el) { await act(async () => { root.render(el); }); await settle(); },
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
    // @ts-expect-error exposed for the remount test
    tree,
  };
}

/** Let effects, microtasks and requestAnimationFrame run. */
export async function settle(ms = 60) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
}
