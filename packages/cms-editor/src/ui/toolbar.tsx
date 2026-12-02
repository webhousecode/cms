import { cn } from "../cn";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../tooltip";

/* ─── Toolbar button ─────────────────────────────────────────── */
export function Btn({
  tooltip, active, disabled, onClick, children, testId,
}: {
  tooltip: string; active?: boolean; disabled?: boolean;
  onClick: () => void; children: import("react").ReactNode; testId?: string;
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

export function Sep() {
  return <div style={{ width: "1px", height: "1.25rem", backgroundColor: "var(--border)", margin: "0 0.5rem", flexShrink: 0 }} />;
}

function CtxSep() {
  return <div style={{ width: "1px", height: "1rem", backgroundColor: "var(--border)", margin: "0 0.25rem", flexShrink: 0 }} />;
}
