import { useRef, useState } from "react";


/* ─── Confirm-delete hook ───────────────────────────────────────── */
export function useConfirmDelete(onDelete: () => void, timeout = 3500) {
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
export function CtxBtn({ title, active, danger, onClick, children }: {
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
export function DragHandle() {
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

export function CtxSep() {
  return <div style={{ width: "1px", height: "1rem", backgroundColor: "var(--border)", margin: "0 0.25rem", flexShrink: 0 }} />;
}
