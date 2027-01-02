/**
 * Site-scoped path resolution.
 *
 * In single-site mode: reads from CMS_CONFIG_PATH env var (as always).
 * In multi-site mode: reads from the active site's registry entry.
 *
 * Every lib that needs projectDir, dataDir, or uploadDir should use this
 * instead of reading CMS_CONFIG_PATH directly.
 */
import path from "node:path";
import { cookies } from "next/headers";
import { loadRegistry, findSite, findOrg, getDefaultSite, type SiteEntry, type Registry } from "./site-registry";

/** Thrown when active org has no sites — caught by layout to show OrgSidebar */
export class EmptyOrgError extends Error {
  constructor(message: string) { super(message); this.name = "EmptyOrgError"; }
}

/**
 * Cache directory for GitHub-backed sites.
 * Uses {cms-admin-dir}/.cache/ so it works in Docker, Fly.io, etc.
 * Falls back to ~/.webhouse/.cache if CMS_CONFIG_PATH is not set.
 */
function getCmsAdminCacheDir(): string {
  const configPath = process.env.CMS_CONFIG_PATH;
  if (configPath) {
    return path.join(path.dirname(path.resolve(configPath)), ".cache");
  }
  return path.join(process.env.HOME ?? "/tmp", ".webhouse", ".cache");
}

/** F211.2 — server-side translator for this request (English outside a request). */
async function serverT() {
  return (await import("@/i18n/server")).getServerTSafe();
}

export interface SitePaths {
  configPath: string;    // absolute path to cms.config.ts
  projectDir: string;    // dirname of configPath
  dataDir: string;       // projectDir/_data
  contentDir: string;    // projectDir/content (or registry override)
  uploadDir: string;     // site's upload directory
  previewUrl: string;    // preview site URL
}

/**
 * Which tenant is this call for: request-scoped override > cookies > registry default.
 *
 * Exported because work that OUTLIVES a request — a translation kicked off after
 * the response is decided, a background job — must capture the ids WHILE the
 * request context is still alive and carry them itself. `cookies()` throws once
 * that context is gone and the catch below then answers with the registry
 * DEFAULT site: a silent, plausible-looking wrong tenant rather than an error.
 * Anything running outside a request should resolve the ids here first and wrap
 * itself in `withSiteContext({ orgId, siteId }, …)`.
 */
export async function resolveActiveSiteIds(
  registry: Registry,
): Promise<{ orgId: string; siteId: string }> {
  const { getSiteContextOverride } = await import("./site-context");
  const override = getSiteContextOverride();
  if (override?.orgId && override?.siteId) {
    return { orgId: override.orgId, siteId: override.siteId };
  }
  try {
    const cookieStore = await cookies();
    return {
      orgId: cookieStore.get("cms-active-org")?.value ?? registry.defaultOrgId,
      siteId: cookieStore.get("cms-active-site")?.value ?? registry.defaultSiteId,
    };
  } catch {
    // cookies() throws outside a request context (instrumentation, background work).
    return { orgId: registry.defaultOrgId, siteId: registry.defaultSiteId };
  }
}

/**
 * Get paths for the currently active site.
 * Works in both single-site and multi-site mode.
 */
export async function getActiveSitePaths(): Promise<SitePaths> {
  const registry = await loadRegistry();

  if (!registry) {
    // Single-site mode
    const configPath = process.env.CMS_CONFIG_PATH;
    if (!configPath) throw new Error("CMS_CONFIG_PATH not set"); // i18n-ignore: operator boot error (env var)
    const abs = path.resolve(configPath);
    const projectDir = path.dirname(abs);
    return {
      configPath: abs,
      projectDir,
      dataDir: path.join(projectDir, "_data"),
      contentDir: path.join(projectDir, "content"),
      uploadDir: process.env.UPLOAD_DIR ?? path.join(projectDir, "public", "uploads"),
      previewUrl: process.env.NEXT_PUBLIC_PREVIEW_SITE_URL ?? "",
    };
  }

  // Multi-site mode — check request-scoped override first (token-based
  // API callers use this), then fall back to cookies (session users).
  const { orgId, siteId } = await resolveActiveSiteIds(registry);

  // Guard: if active org has no sites, don't fall through to another org's site
  const activeOrg = findOrg(registry, orgId);
  if (activeOrg && activeOrg.sites.length === 0) {
    throw new EmptyOrgError((await serverT())("system.lib.noSitesInOrg"));
  }

  const site = findSite(registry, orgId, siteId);
  if (!site) {
    // Try first site in active org
    const firstInOrg = activeOrg?.sites[0];
    if (firstInOrg) return siteToPaths(firstInOrg);
    // Only fall back to default if no active org found (shouldn't happen)
    const def = getDefaultSite(registry);
    if (!def) throw new EmptyOrgError((await serverT())("system.lib.noSitesInRegistry"));
    return siteToPaths(def.site);
  }

  return siteToPaths(site);
}

function siteToPaths(site: { id?: string; configPath: string; contentDir?: string; uploadDir?: string; previewUrl?: string; adapter?: string }): SitePaths {
  // GitHub sites don't have a local project directory — use a cache folder
  // relative to the CMS admin install dir (works in Docker/Fly.io/etc.)
  if (site.adapter === "github" || site.configPath.startsWith("github://")) {
    const siteId = (site as { id?: string }).id ?? "github-site";
    const cacheDir = path.join(getCmsAdminCacheDir(), "sites", siteId);
    return {
      configPath: site.configPath,
      projectDir: cacheDir,
      dataDir: path.join(cacheDir, "_data"),
      contentDir: path.join(cacheDir, "content"),
      uploadDir: site.uploadDir ?? path.join(cacheDir, "uploads"),
      previewUrl: site.previewUrl ?? "",
    };
  }

  const abs = path.resolve(site.configPath);
  const projectDir = path.dirname(abs);
  return {
    configPath: abs,
    projectDir,
    dataDir: path.join(site.contentDir ?? path.join(projectDir, "content"), "..", "_data"),
    contentDir: site.contentDir ?? path.join(projectDir, "content"),
    uploadDir: site.uploadDir ?? path.join(projectDir, "public", "uploads"),
    previewUrl: site.previewUrl ?? "",
  };
}

/**
 * Get the full SiteEntry for the currently active site.
 * Returns null in single-site mode (no registry).
 */
/** The org/site this request acts on; null in single-site mode. */
export async function getActiveSiteIds(): Promise<{ orgId: string; siteId: string } | null> {
  const registry = await loadRegistry();
  return registry ? resolveActiveSiteIds(registry) : null;
}

export async function getActiveSiteEntry(): Promise<SiteEntry | null> {
  const registry = await loadRegistry();
  if (!registry) return null;

  const { orgId, siteId } = await resolveActiveSiteIds(registry);

  // Guard: if active org has no sites, return null (don't leak another org's site)
  const activeOrg = findOrg(registry, orgId);
  if (activeOrg && activeOrg.sites.length === 0) return null;

  const site = findSite(registry, orgId, siteId);
  if (site) return site;

  // Try first site in active org
  const firstInOrg = activeOrg?.sites[0];
  if (firstInOrg) return firstInOrg;

  return null;
}

/**
 * Get SitePaths for a specific org+site without requiring cookies.
 * Used by unauthenticated endpoints (e.g. calendar feed) that receive org/site as query params.
 */
export async function getSitePathsFor(orgId: string, siteId: string): Promise<SitePaths | null> {
  const registry = await loadRegistry();
  if (!registry) {
    // Single-site mode — return default paths
    const configPath = process.env.CMS_CONFIG_PATH;
    if (!configPath) return null;
    const abs = path.resolve(configPath);
    const projectDir = path.dirname(abs);
    return {
      configPath: abs,
      projectDir,
      dataDir: path.join(projectDir, "_data"),
      contentDir: path.join(projectDir, "content"),
      uploadDir: process.env.UPLOAD_DIR ?? path.join(projectDir, "public", "uploads"),
      previewUrl: process.env.NEXT_PUBLIC_PREVIEW_SITE_URL ?? "",
    };
  }

  const site = findSite(registry, orgId, siteId);
  if (!site) return null;
  return siteToPaths(site);
}

/** Get the _data directory path for a specific site */
export async function getSiteDataDir(orgId: string, siteId: string): Promise<string | null> {
  const paths = await getSitePathsFor(orgId, siteId);
  return paths?.dataDir ?? null;
}

/**
 * Synchronous fallback for cases where cookies() isn't available.
 * Only works in single-site mode. Returns null if CMS_CONFIG_PATH is unset.
 */
export function getSingleSitePathsSync(): SitePaths | null {
  const configPath = process.env.CMS_CONFIG_PATH;
  if (!configPath) return null;
  const abs = path.resolve(configPath);
  const projectDir = path.dirname(abs);
  return {
    configPath: abs,
    projectDir,
    dataDir: path.join(projectDir, "_data"),
    contentDir: path.join(projectDir, "content"),
    uploadDir: process.env.UPLOAD_DIR ?? path.join(projectDir, "public", "uploads"),
    previewUrl: process.env.NEXT_PUBLIC_PREVIEW_SITE_URL ?? "",
  };
}
