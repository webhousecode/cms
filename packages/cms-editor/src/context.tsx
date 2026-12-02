import { createContext, createElement, useContext, type ReactNode } from "react";
import type { EditorProviders, Notifier, TranslateFn } from "./providers";
import { defaultT } from "./i18n/translate";

const defaultNotify: Notifier = {
  success: () => {},
  error: (message) => console.error(`[cms-editor] ${message}`),
};

const EditorContext = createContext<EditorProviders>({});

/** Hand the editor its providers. Everything is optional; a missing one switches that tool off. */
export function EditorProvider({ providers, children }: { providers: EditorProviders; children: ReactNode }) {
  return createElement(EditorContext.Provider, { value: providers }, children);
}

export function useEditorProviders(): EditorProviders {
  return useContext(EditorContext);
}

/** The host's `t`, or the package's English catalog. */
export function useT(): TranslateFn {
  return useContext(EditorContext).t ?? defaultT;
}

/**
 * Is this toolbar tool switched on? No `capabilities` given → everything is on
 * (the old cms-admin default); a set → only what it lists.
 */
export function useCapability(name: string): boolean {
  const caps = useContext(EditorContext).capabilities;
  return caps === undefined || caps.has(name);
}

export function useNotify(): Notifier {
  return useContext(EditorContext).notify ?? defaultNotify;
}

/** Same as `useCapability`, as a function — for several checks in one component. */
export function useCanUse(): (name: string) => boolean {
  const caps = useContext(EditorContext).capabilities;
  return (name: string) => caps === undefined || caps.has(name);
}
