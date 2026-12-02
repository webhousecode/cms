// @vitest-environment happy-dom
import { describe, it, expect, vi } from "vitest";
import { act, createElement } from "react";
import fs from "fs";
import path from "path";
import { mountEditor, settle } from "./mount";

// F213.2 AC3 — the seven TipTap drift traps cms-admin met in production (components F101, #3230),
// each a test against the LIFTED editor. And AC4 — an editor started with no providers.

describe("trap 3: no false 'changed' at load", () => {
  it.each([
    ["plain text", "Just text."],
    ["a trailing image (TipTap adds an empty paragraph after it)", "Intro.\n\n![A harbour](/uploads/harbour.jpg)"],
    ["a video embed", "[video:https://www.youtube.com/watch?v=abc123]"],
    ["an interactive embed (replaced in a microtask on create)", "!!INTERACTIVE[abc123|My chart]"],
    ["a snippet and an svg", "{{snippet:footer-note}}\n\n{{svg:logo-mark|The mark}}"],
  ])("%s: onChange is not called by loading it", async (_n, value) => {
    const onChange = vi.fn();
    const m = await mountEditor({ value, onChange });
    await settle(120);
    expect(onChange).not.toHaveBeenCalled();
    await m.unmount();
  });

  it("negative control: a real edit DOES call onChange", async () => {
    const onChange = vi.fn();
    const m = await mountEditor({ value: "Hello", onChange });
    await settle(120);
    await act(async () => { m.editor().chain().focus("end").insertContent(" world").run(); });
    expect(onChange).toHaveBeenCalled();
    expect(String(onChange.mock.calls.at(-1)?.[0])).toContain("Hello world");
    await m.unmount();
  });
});

describe("trap 2: typing does not re-render the editor tree per keystroke", () => {
  it("30 keystrokes cause only a handful of React commits", async () => {
    const m = await mountEditor({ value: "Start" });
    await settle(120);
    const before = m.commits.count;
    for (let i = 0; i < 30; i++) await act(async () => { m.editor().commands.insertContent("x"); });
    const extra = m.commits.count - before;
    // Written down as measured: a per-keystroke re-render would give ≥ 30.
    expect(extra).toBeLessThan(10);
    await m.unmount();
  });
});

describe("trap 4: remount per document", () => {
  it("a new key shows the new document, not the old one", async () => {
    const m = await mountEditor({ value: "Document A text", docKey: "a" });
    expect(m.container.textContent).toContain("Document A text");
    await m.rerender((m as unknown as { tree(p: unknown): never }).tree({ value: "Document B text", docKey: "b" }));
    expect(m.container.textContent).toContain("Document B text");
    expect(m.container.textContent).not.toContain("Document A text");
    await m.unmount();
  });
});

describe("trap 5: Word / Google Docs paste is cleaned", () => {
  it("transformPastedHTML strips Office cruft", async () => {
    const m = await mountEditor({ value: "x" });
    const transform = m.editor().view.props.transformPastedHTML as (html: string) => string;
    const out = transform('<p class="MsoNormal" style="mso-line-height-alt:12pt"><o:p></o:p><font face="Calibri">text</font></p>');
    expect(out).not.toMatch(/o:p|Mso|mso-|<font/);
    expect(out).toContain("text");
    await m.unmount();
  });
});

describe("trap 6: every custom node has its own markdown serializer", () => {
  it("each custom node carries storage.markdown.serialize", async () => {
    const m = await mountEditor({ value: "x" });
    const custom = ["image", "blockMarker", "videoEmbed", "audioEmbed", "interactiveEmbed", "mapEmbed", "fileAttachment", "snippetEmbed", "svgEmbed", "callout"];
    const exts = m.editor().extensionManager.extensions;
    const missing = custom.filter((name) => {
      const ext = exts.find((e) => e.name === name);
      return typeof (ext?.storage as { markdown?: { serialize?: unknown } } | undefined)?.markdown?.serialize !== "function";
    });
    expect(missing).toEqual([]);
    await m.unmount();
  });
});

describe("trap 7: no blob: URL in the saved document", () => {
  it("the package never creates object URLs", () => {
    const src = path.resolve(__dirname, "..");
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? (e.name === "__tests__" ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]);
    const hits = walk(src).filter((f) => /\.(ts|tsx)$/.test(f) && /createObjectURL|["'`]blob:/.test(fs.readFileSync(f, "utf-8")));
    expect(hits).toEqual([]);
  });
});

describe("AC4: an editor started with NO providers", () => {
  it("still edits plain text, headings, lists and links", async () => {
    const onChange = vi.fn();
    const m = await mountEditor({ value: "", onChange });
    await act(async () => {
      m.editor().chain().focus()
        .insertContent("Title").toggleHeading({ level: 2 }).run();
    });
    await act(async () => {
      m.editor().chain().focus().insertContentAt(m.editor().state.doc.content.size, "<p>Body with <a href=\"https://example.com\">a link</a></p><ul><li>one</li><li>two</li></ul>").run();
    });
    const md = (m.editor().storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
    expect(md).toContain("## Title");
    expect(md).toContain("[a link](https://example.com)");
    expect(md).toMatch(/- one\n- two/);
    await m.unmount();
  });

  it("a tool that needs a missing provider reports a clear error and does not throw", async () => {
    const error = vi.fn();
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    const m = await mountEditor({ value: "x" }, { notify: { success: () => {}, error } });
    const input = m.container.querySelector('[data-testid="toolbar-image-file-input"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    const file = new File(["x"], "a.png", { type: "image/png" });
    Object.defineProperty(input, "files", { value: [file] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(120);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("media");
    expect(unhandled).not.toHaveBeenCalled();
    process.off("unhandledRejection", unhandled);
    await m.unmount();
  });

  it("the same tool with a provider uploads and inserts the provider's URL", async () => {
    const upload = vi.fn(async () => ({ url: "/uploads/from-provider.png" }));
    const m = await mountEditor({ value: "x" }, { media: { upload, list: async () => [] } });
    const input = m.container.querySelector('[data-testid="toolbar-image-file-input"]') as HTMLInputElement;
    Object.defineProperty(input, "files", { value: [new File(["x"], "a.png", { type: "image/png" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await settle(120);
    expect(upload).toHaveBeenCalledTimes(1);
    const md = (m.editor().storage as unknown as { markdown: { getMarkdown(): string } }).markdown.getMarkdown();
    expect(md).toContain("/uploads/from-provider.png");
    expect(md).not.toContain("blob:");
    await m.unmount();
  });
});
