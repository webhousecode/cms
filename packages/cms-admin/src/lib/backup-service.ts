/**
 * Backup & Restore service.
 *
 * Per-site backup: fetches ALL content via CMS API (works for both
 * filesystem and GitHub-backed sites), zips into a timestamped archive.
 * Backups stored in {dataDir}/backups/.
 * Manifest tracks all snapshots.
 */
import { isInstanceCredentialFile } from "./beam/redact";
import { loadRegistry } from "./site-registry";
import { existsSync, readdirSync, statSync, createReadStream, createWriteStream, mkdirSync, rmSync } from "node:fs";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import archiver from "archiver";
import { getActiveSitePaths, getActiveSiteEntry } from "./site-paths";
import { getAdminCms, getAdminConfig } from "./cms";
import { getServerTSafe } from "@/i18n/server";

export interface BackupSnapshot {
  id: string;
  timestamp: string;
  trigger: "manual" | "scheduled";
  sizeBytes: number;
  documentCount: number;
  collections: Record<string, number>;
  fileName: string;
  status: "creating" | "complete" | "failed";
  error?: string;
  /** Feature flags active at backup time — helps restore know what to expect */
  features?: string[];
  /** F95: Cloud provider that received this backup */
  cloudProvider?: string;
  /** F95: Cloud upload error (non-fatal — local backup still exists) */
  cloudError?: string;
}

interface BackupManifest {
  snapshots: BackupSnapshot[];
}

// ── Paths ────────────────────────────────────────────────────

async function backupDir(): Promise<string> {
  const { dataDir } = await getActiveSitePaths();
  const dir = path.join(dataDir, "backups");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

async function manifestPath(): Promise<string> {
  return path.join(await backupDir(), "manifest.json");
}

async function loadManifest(): Promise<BackupManifest> {
  const p = await manifestPath();
  if (!existsSync(p)) return { snapshots: [] };
  const raw = await readFile(p, "utf-8");
  return JSON.parse(raw) as BackupManifest;
}

async function saveManifest(manifest: BackupManifest): Promise<void> {
  await writeFile(await manifestPath(), JSON.stringify(manifest, null, 2));
}

// ── Create Backup ────────────────────────────────────────────

export async function createBackup(trigger: "manual" | "scheduled" = "manual"): Promise<BackupSnapshot> {
  const sitePaths = await getActiveSitePaths();
  const { dataDir } = sitePaths;
  const siteEntry = await getActiveSiteEntry();
  const dir = await backupDir();
  const manifest = await loadManifest();

  const now = new Date();
  const shortId = Math.random().toString(36).slice(2, 8);
  // i18n-ignore: file name (backup id)
  const dateStr = now.toLocaleDateString("da-DK", { day: "2-digit", month: "2-digit", year: "numeric" })
    .replace(/\//g, "-").replace(/\./g, "-");
  // i18n-ignore: file name (backup id)
  const timeStr = now.toLocaleTimeString("da-DK", { hour: "2-digit", minute: "2-digit" })
    .replace(/[:.]/g, "");
  const siteName = (siteEntry?.name ?? "site").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-+$/, "");
  const id = `${siteName}_${dateStr}-${timeStr}_${shortId}`;
  const fileName = `${id}.zip`; // i18n-ignore: file name
  const zipPath = path.join(dir, fileName);

  const snapshot: BackupSnapshot = {
    id,
    timestamp: now.toISOString(),
    trigger,
    sizeBytes: 0,
    documentCount: 0,
    collections: {},
    fileName,
    status: "creating",
  };

  manifest.snapshots.unshift(snapshot);
  await saveManifest(manifest);

  try {
    // Fetch ALL content via CMS API (works for filesystem AND GitHub-backed sites)
    const cms = await getAdminCms();
    const config = await getAdminConfig();
    const collectionNames = config.collections.map((c) => c.name);

    const allContent: Record<string, unknown[]> = {};
    let totalDocs = 0;

    for (const colName of collectionNames) {
      try {
        const { documents } = await cms.content.findMany(colName, {});
        allContent[colName] = documents;
        snapshot.collections[colName] = documents.length;
        totalDocs += documents.length;
      } catch {
        // Skip collections that fail (e.g. empty)
        allContent[colName] = [];
        snapshot.collections[colName] = 0;
      }
    }

    snapshot.documentCount = totalDocs;

    // Create zip
    const multiTenant = (await loadRegistry()) !== null;
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      const archive = archiver("zip", { zlib: { level: 6 } });

      output.on("close", () => resolve());
      archive.on("error", (err) => reject(err));
      archive.pipe(output);

      // Add each document as content/{collection}/{slug}.json
      for (const [colName, docs] of Object.entries(allContent)) {
        for (const doc of docs) {
          const d = doc as { slug?: string; id?: string };
          const slug = d.slug ?? d.id ?? "unknown";
          archive.append(JSON.stringify(doc, null, 2), {
            name: `content/${colName}/${slug}.json`,
          });
        }
      }

      // Add cms.config.ts (site schema definition — critical for restore)
      const { configPath } = sitePaths;
      if (!configPath.startsWith("github://") && existsSync(configPath)) {
        // Filesystem site — include the local config file
        archive.file(configPath, { name: `cms.config.ts` });
      } else if (configPath.startsWith("github://")) {
        // GitHub site — fetch config content via the already-loaded config object
        // Store as JSON representation since we can't fetch the raw .ts file here
        const configJson = JSON.stringify(
          { collections: config.collections.map((c: any) => ({ name: c.name, fields: c.fields, sourceLocale: c.sourceLocale, locales: c.locales })) },
          null,
          2,
        );
        archive.append(configJson, { name: "cms.config.json" });
      }

      // Add _data/ directory (local metadata — agents, settings, etc.)
      if (existsSync(dataDir)) {
        const dataEntries = readdirSync(dataDir);
        for (const entry of dataEntries) {
          if (entry === "backups") continue; // don't backup backups
          if (entry === "user-state") continue; // ephemeral
          // Security W53 H5 — with several tenants, a server-wide credential file lying in one site's
          // _data must not travel in that site's backup. A single-site install keeps everything.
          if (multiTenant && isInstanceCredentialFile(entry)) continue;
          const full = path.join(dataDir, entry);
          const stat = statSync(full);
          if (stat.isDirectory()) {
            archive.directory(full, `_data/${entry}`);
          } else {
            archive.file(full, { name: `_data/${entry}` });
          }
        }
      }

      archive.finalize();
    });

    const stat = statSync(zipPath);
    snapshot.sizeBytes = stat.size;
    snapshot.status = "complete";

    // Detect active features for restore compatibility
    const features: string[] = [];
    try {
      const { readSiteConfig } = await import("./site-config");
      const siteConfig = await readSiteConfig();
      if (siteConfig.locales?.length > 0) features.push("i18n");
      if (siteConfig.backupWebhooks?.length > 0 || siteConfig.publishWebhooks?.length > 0) features.push("webhooks");
      if (siteConfig.deployProvider && siteConfig.deployProvider !== "off") features.push("deploy");
    } catch { /* non-critical */ }
    snapshot.features = features;

    // F95: Upload to cloud provider if configured
    try {
      const { readSiteConfig } = await import("./site-config");
      const siteConfig = await readSiteConfig();
      if (siteConfig.backupProvider && siteConfig.backupProvider !== "off") {
        const { createBackupProvider } = await import("./backup/providers");
        const providerConfig = buildProviderConfig(siteConfig);
        if (providerConfig) {
          const provider = await createBackupProvider(providerConfig);
          const zipData = await readFile(zipPath);
          await provider.upload(fileName, Buffer.from(zipData));
          snapshot.cloudProvider = siteConfig.backupProvider;
        }
      }
    } catch (cloudErr) {
      // Cloud upload failure is non-fatal — local backup still exists
      const cloudErrMsg = cloudErr instanceof Error ? cloudErr.message : String(cloudErr);
      console.error("[backup] Cloud upload failed:", cloudErrMsg);
      snapshot.cloudError = cloudErrMsg;

      // Notify via webhooks if cloud backup fails (quota, auth, etc.)
      try {
        const { readSiteConfig } = await import("./site-config");
        const cfg = await readSiteConfig();
        if (cfg.backupWebhooks?.length > 0) {
          const payload = {
            event: "backup.cloud_error",
            timestamp: new Date().toISOString(),
            backup: { id: snapshot.id, fileName: snapshot.fileName },
            error: cloudErrMsg,
            message: `Cloud backup failed: ${cloudErrMsg}`, // i18n-ignore: outgoing webhook payload (F210.4)
          };
          for (const wh of cfg.backupWebhooks) {
            fetch(wh.url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
              signal: AbortSignal.timeout(10000),
            }).catch(() => {});
          }
        }
      } catch { /* webhook dispatch is best-effort */ }
    }
  } catch (err) {
    snapshot.status = "failed";
    snapshot.error = err instanceof Error ? err.message : String(err);
  }

  // Update manifest with final status
  const idx = manifest.snapshots.findIndex((s) => s.id === id);
  if (idx >= 0) manifest.snapshots[idx] = snapshot;
  await saveManifest(manifest);

  // F95: Prune by storage limit if configured
  if (snapshot.status === "complete") {
    try {
      const { readSiteConfig } = await import("./site-config");
      const cfg = await readSiteConfig();
      if (cfg.backupMaxStorageGB > 0) {
        const maxBytes = cfg.backupMaxStorageGB * 1024 * 1024 * 1024;
        const pruned = await pruneByStorageLimit(maxBytes);
        if (pruned > 0) console.log(`[backup] Pruned ${pruned} old backup(s) to stay under ${cfg.backupMaxStorageGB} GB limit`);
      }
    } catch { /* non-critical */ }
  }

  return snapshot;
}

/** Build provider config from site config fields */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function buildProviderConfig(siteConfig: any) {
  const provider = siteConfig.backupProvider as string;
  switch (provider) {
    case "pcloud":
      if (!siteConfig.backupPcloudEmail || !siteConfig.backupPcloudPassword) return null;
      return {
        type: "pcloud" as const,
        pcloud: {
          email: siteConfig.backupPcloudEmail as string,
          password: siteConfig.backupPcloudPassword as string,
          euRegion: (siteConfig.backupPcloudEu as boolean) ?? true,
        },
      };
    case "s3":
      if (!siteConfig.backupS3Bucket || !siteConfig.backupS3AccessKeyId || !siteConfig.backupS3SecretAccessKey) return null;
      return {
        type: "s3" as const,
        s3: {
          provider: (siteConfig.backupS3Provider || "custom") as "scaleway" | "r2" | "b2" | "hetzner" | "s3" | "custom",
          endpoint: siteConfig.backupS3Endpoint as string,
          region: siteConfig.backupS3Region as string,
          bucket: siteConfig.backupS3Bucket as string,
          accessKeyId: siteConfig.backupS3AccessKeyId as string,
          secretAccessKey: siteConfig.backupS3SecretAccessKey as string,
          prefix: (siteConfig.backupS3Prefix as string) || "cms-backups/",
        },
      };
    default:
      return null;
  }
}

// ── List Backups ─────────────────────────────────────────────

export async function listBackups(): Promise<BackupSnapshot[]> {
  const manifest = await loadManifest();
  return manifest.snapshots;
}

// ── Get single backup ────────────────────────────────────────

export async function getBackup(id: string): Promise<BackupSnapshot | null> {
  const manifest = await loadManifest();
  return manifest.snapshots.find((s) => s.id === id) ?? null;
}

// ── Get backup file path ─────────────────────────────────────

export async function getBackupFilePath(id: string): Promise<string | null> {
  const snapshot = await getBackup(id);
  if (!snapshot) return null;
  const dir = await backupDir();
  const p = path.join(dir, snapshot.fileName);
  return existsSync(p) ? p : null;
}

// ── Delete Backup ────────────────────────────────────────────

export async function deleteBackup(id: string): Promise<boolean> {
  const manifest = await loadManifest();
  const idx = manifest.snapshots.findIndex((s) => s.id === id);
  if (idx < 0) return false;

  const snapshot = manifest.snapshots[idx];
  const dir = await backupDir();
  const zipPath = path.join(dir, snapshot.fileName);
  if (existsSync(zipPath)) rmSync(zipPath);

  manifest.snapshots.splice(idx, 1);
  await saveManifest(manifest);
  return true;
}

// ── Restore from Backup ──────────────────────────────────────

export async function restoreBackup(id: string): Promise<{ restored: number; error?: string }> {
  const filePath = await getBackupFilePath(id);
  const t = await getServerTSafe();
  if (!filePath) return { restored: 0, error: t("deployText.backupService.fileNotFound") };

  const sitePaths = await getActiveSitePaths();
  const { configPath, dataDir } = sitePaths;
  const siteEntry = await getActiveSiteEntry();
  const isGitHub = configPath.startsWith("github://") || siteEntry?.adapter === "github";

  // Use unzip via child_process (avoid extra dependency)
  const { execFileSync } = await import("node:child_process");
  const { cpSync } = await import("node:fs");

  // Create a temp directory for extraction
  const tmpDir = path.join(path.dirname(filePath), `_restore-${Date.now()}`);
  mkdirSync(tmpDir, { recursive: true });

  try {
    execFileSync("unzip", ["-o", filePath, "-d", tmpDir], { stdio: "pipe" });

    let restored = 0;

    // Restore content/
    const extractedContent = path.join(tmpDir, "content");
    if (existsSync(extractedContent)) {
      if (isGitHub && siteEntry?.github) {
        // ── GitHub restore: push each document to the repo ──
        restored = await restoreContentToGitHub(extractedContent, siteEntry);
      } else {
        // ── Filesystem restore: copy files locally ──
        const { contentDir } = sitePaths;
        if (!existsSync(contentDir)) mkdirSync(contentDir, { recursive: true });
        cpSync(extractedContent, contentDir, { recursive: true, force: true });
        for (const entry of readdirSync(extractedContent)) {
          const full = path.join(extractedContent, entry);
          if (statSync(full).isDirectory()) {
            restored += readdirSync(full).filter((f) => f.endsWith(".json")).length;
          }
        }
      }
    }

    // Restore _data/ (excluding backups) — always local, even for GitHub sites
    const extractedData = path.join(tmpDir, "_data");
    if (existsSync(extractedData)) {
      if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });
      for (const entry of readdirSync(extractedData)) {
        if (entry === "backups") continue;
        const src = path.join(extractedData, entry);
        const dest = path.join(dataDir, entry);
        cpSync(src, dest, { recursive: true, force: true });
      }
    }

    return { restored };
  } catch (err) {
    return { restored: 0, error: err instanceof Error ? err.message : String(err) };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

// ── GitHub content restore ──────────────────────────────────

async function restoreContentToGitHub(
  extractedContentDir: string,
  siteEntry: NonNullable<Awaited<ReturnType<typeof getActiveSiteEntry>>>,
): Promise<number> {
  const gh = siteEntry.github;
  if (!gh) throw new Error((await getServerTSafe())("deployText.backupService.githubConfigMissing"));

  const { resolveToken } = await import("./site-pool");
  const token = await resolveToken(gh.token);
  const owner = gh.owner;
  const repo = gh.repo;
  const branch = gh.branch ?? "main";
  const contentDir = gh.contentDir ?? "content";
  const baseUrl = "https://api.github.com";

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };

  let restored = 0;

  for (const collection of readdirSync(extractedContentDir)) {
    const colDir = path.join(extractedContentDir, collection);
    if (!statSync(colDir).isDirectory()) continue;

    const files = readdirSync(colDir).filter((f) => f.endsWith(".json"));
    for (const file of files) {
      const filePath = path.join(colDir, file);
      const content = await readFile(filePath, "utf-8");
      const ghPath = `${contentDir}/${collection}/${file}`;

      // Get current SHA (needed for update)
      let sha: string | undefined;
      try {
        const getRes = await fetch(
          `${baseUrl}/repos/${owner}/${repo}/contents/${ghPath}?ref=${branch}`,
          { headers },
        );
        if (getRes.ok) {
          const data = (await getRes.json()) as { sha: string };
          sha = data.sha;
        }
      } catch { /* file doesn't exist yet */ }

      const body: Record<string, unknown> = {
        message: `cms: restore ${collection}/${file.replace(".json", "")}`, // i18n-ignore: git commit message
        content: Buffer.from(content, "utf-8").toString("base64"),
        branch,
      };
      if (sha) body.sha = sha;

      const putRes = await fetch(
        `${baseUrl}/repos/${owner}/${repo}/contents/${ghPath}`,
        { method: "PUT", headers, body: JSON.stringify(body) },
      );

      if (!putRes.ok) {
        const errText = await putRes.text().catch(() => "");
        console.error(`[restore] GitHub PUT failed for ${ghPath}: ${putRes.status} ${errText}`);
        continue;
      }

      restored++;
    }
  }

  return restored;
}

// ── Prune old backups ────────────────────────────────────────

export async function pruneBackups(retentionDays: number = 30): Promise<number> {
  const manifest = await loadManifest();
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const dir = await backupDir();
  let pruned = 0;

  const keep = manifest.snapshots.filter((s) => {
    if (new Date(s.timestamp) < cutoff) {
      const zipPath = path.join(dir, s.fileName);
      if (existsSync(zipPath)) rmSync(zipPath);
      pruned++;
      return false;
    }
    return true;
  });

  manifest.snapshots = keep;
  await saveManifest(manifest);
  return pruned;
}

// ── Prune by storage limit ──────────────────────────────────

/**
 * Delete oldest backups until total storage is under maxBytes.
 * Called after every backup when backupMaxStorageGB > 0.
 * Always keeps at least the most recent backup.
 */
export async function pruneByStorageLimit(maxBytes: number): Promise<number> {
  if (maxBytes <= 0) return 0;

  const manifest = await loadManifest();
  const dir = await backupDir();

  // Sort oldest first (manifest is newest-first)
  const sorted = [...manifest.snapshots].reverse();

  // Calculate total size
  let totalSize = sorted.reduce((sum, s) => sum + (s.sizeBytes || 0), 0);

  let pruned = 0;
  // Delete oldest until under limit — always keep at least 1
  while (totalSize > maxBytes && sorted.length > 1) {
    const oldest = sorted.shift()!;
    totalSize -= oldest.sizeBytes || 0;
    const zipPath = path.join(dir, oldest.fileName);
    if (existsSync(zipPath)) rmSync(zipPath);

    // Also try to delete from cloud provider
    try {
      const { readSiteConfig } = await import("./site-config");
      const siteConfig = await readSiteConfig();
      if (siteConfig.backupProvider && siteConfig.backupProvider !== "off") {
        const { createBackupProvider } = await import("./backup/providers");
        const providerConfig = buildProviderConfig(siteConfig);
        if (providerConfig) {
          const provider = await createBackupProvider(providerConfig);
          await provider.delete(oldest.fileName).catch(() => {});
        }
      }
    } catch { /* best effort */ }

    manifest.snapshots = manifest.snapshots.filter((s) => s.id !== oldest.id);
    pruned++;
  }

  if (pruned > 0) await saveManifest(manifest);
  return pruned;
}
