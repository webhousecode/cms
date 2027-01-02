/** Where a login may send the browser afterwards: an /admin path on this origin, nothing else. */
export function safeReturnTo(raw: string | null | undefined): string {
  if (!raw) return "/admin";
  const base = "https://cms.invalid";
  try {
    const first = new URL(raw, base);
    if (first.origin !== base) return "/admin";
    const path = first.pathname + first.search;
    const second = new URL(path, base);
    if (second.origin !== base || second.pathname !== first.pathname) return "/admin";
    return path === "/admin" || path.startsWith("/admin/") || path.startsWith("/admin?") ? path : "/admin";
  } catch {
    return "/admin";
  }
}
