import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "prosemirror-state";

/* ─── Text drag-and-drop ────────────────────────────────────────── */
export const TextDragDrop = Extension.create({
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
