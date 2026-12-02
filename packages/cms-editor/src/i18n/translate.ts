import { EN } from "./en";

/** `{name}` placeholders, same as @broberg/i18n. */
export function interpolate(text: string, params?: Record<string, string | number>): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/** The package's default `t`: its English catalog, then the key itself. */
export function defaultT(key: string, params?: Record<string, string | number>): string {
  return interpolate(EN[key] ?? key, params);
}
