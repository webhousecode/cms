import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { EditorProvider } from "../context";
import { RichTextEditor } from "../rich-text-editor";

// Trap 1: immediatelyRender:false — rendering on the server (no DOM) must not throw TipTap's
// "SSR has been detected" error.
describe("trap 1: server rendering", () => {
  it("renders RichTextEditor with renderToString without throwing", () => {
    expect(typeof document).toBe("undefined"); // really the node environment
    const html = renderToString(
      createElement(EditorProvider, { providers: {}, children: createElement(RichTextEditor, { value: "# Hi", onChange: () => {} }) }),
    );
    expect(typeof html).toBe("string");
  });
});
