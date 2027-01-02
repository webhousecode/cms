/* i18n-ignore-file: MCP protocol endpoint — tool results, errors and server info are returned to an AI client, not shown to a person */
import { mcpAdminSessions } from "@/lib/mcp-admin-sessions";
import { type NextRequest, NextResponse } from "next/server";
import { NextSSETransport, registerTransportSession } from "@webhouse/cms-mcp-client";
import { createAdminMcpServer, initAuditLog, type AiGenerator, type AdminServices } from "@webhouse/cms-mcp-server";
import { getApiKey } from "@/lib/ai-config";
import { resolveApiKeyToSite } from "@/lib/mcp-config";
import fs from "fs/promises";
import path from "path";
import { resolveJwtSecret } from "@/lib/dev-jwt-secret";
import { revisionsFileFor, internalApiPath, internalCallHeaders } from "@/lib/mcp-admin-paths";
import { redactSiteConfigForMcp } from "@/lib/site-config-redact";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  // Resolve API key → specific org+site (no cookie dependency)
  const resolved = await resolveApiKeyToSite(
    request.headers.get("authorization"),
    request.headers.get("fly-client-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
  );
  if (!resolved) {
    console.warn(`[MCP] Rejected: invalid API key (prefix: ${request.headers.get("authorization")?.slice(7, 15) ?? "none"})`);
    return NextResponse.json({ error: "Invalid API key" }, { status: 401 });
  }
  console.log(`[MCP] Session: ${resolved.orgId}/${resolved.siteId} scopes=[${resolved.scopes}]`);

  // Load CMS instance for the resolved site (not the cookie-active site)
  const { getOrCreateInstance } = await import("@/lib/site-pool");
  const { loadRegistry, findSite } = await import("@/lib/site-registry");
  const { getSiteDataDir, getSitePathsFor } = await import("@/lib/site-paths");

  let cms: Awaited<ReturnType<typeof import("@webhouse/cms").createCms>>;
  let config: import("@webhouse/cms").CmsConfig;
  let dataDir: string;
  let uploadDir: string;
  let projectDir: string;

  if (resolved.orgId === "default" && resolved.siteId === "default") {
    const { getAdminCms, getAdminConfig } = await import("@/lib/cms");
    const { getActiveSitePaths } = await import("@/lib/site-paths");
    cms = await getAdminCms();
    config = await getAdminConfig();
    const paths = await getActiveSitePaths();
    dataDir = paths.dataDir;
    uploadDir = paths.uploadDir;
    projectDir = paths.projectDir;
  } else {
    const registry = await loadRegistry();
    if (!registry) return NextResponse.json({ error: "Registry not found" }, { status: 500 });
    const site = findSite(registry, resolved.orgId, resolved.siteId);
    if (!site) return NextResponse.json({ error: "Site not found" }, { status: 404 });
    const instance = await getOrCreateInstance(resolved.orgId, site);
    cms = instance.cms;
    config = instance.config;
    const paths = await getSitePathsFor(resolved.orgId, resolved.siteId);
    if (!paths) return NextResponse.json({ error: "Site paths not found" }, { status: 500 });
    dataDir = paths.dataDir;
    uploadDir = paths.uploadDir;
    projectDir = paths.projectDir;
  }

  initAuditLog(dataDir);

  // ── Helper: read JSON from dataDir ──────────────────────────────
  async function readJson<T>(relativePath: string): Promise<T | null> {
    try {
      const raw = await fs.readFile(path.join(dataDir, relativePath), "utf-8");
      return JSON.parse(raw) as T;
    } catch { return null; }
  }

  async function writeJson(relativePath: string, data: unknown): Promise<void> {
    const filePath = path.join(dataDir, relativePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(data, null, 2));
  }

  // ── AI Generator ────────────────────────────────────────────────
  let ai: AiGenerator | undefined;
  const mistralKey = await getApiKey("mistral");
  if (mistralKey) {
    const { createAIWithKeys, mistralModel, parseJsonLoose } = await import("@/lib/ai/client");
    const aiClient = createAIWithKeys({ mistral: mistralKey });

    // Read locale from resolved site config (not cookies)
    const siteConfigData = await readJson<Record<string, unknown>>("site-config.json");
    const siteLocale = String(siteConfigData?.defaultLocale ?? "en");

    ai = {
      async generate(intent: string, collectionName: string) {
        const { buildLocaleInstruction } = await import("@/lib/ai/locale-prompt");
        const col = config.collections.find(c => c.name === collectionName);
        if (!col) throw new Error(`Collection "${collectionName}" not found`);
        const fields = col.fields.map((f: { name: string }) => f.name).join(", ");
        const { text: raw } = await aiClient.chat({
          ...mistralModel("mistral-large-latest"),
          maxTokens: 2048,
          system: `${buildLocaleInstruction(siteLocale)}\nYou are a content writer. Return ONLY a JSON object with these fields: ${fields}. Also include a "slug" field (kebab-case, based on the title/name field).`,
          messages: [{ role: "user", content: intent }],
          purpose: "mcp.generate",
        });
        const parsed = parseJsonLoose(raw) as Record<string, string>;
        return { fields: parsed, slug: (parsed.slug ?? "") as string };
      },
      async rewriteField(_collection: string, _slug: string, field: string, instruction: string, currentValue: string) {
        const { buildLocaleInstruction } = await import("@/lib/ai/locale-prompt");
        const { text } = await aiClient.chat({
          ...mistralModel("mistral-large-latest"),
          maxTokens: 1024,
          system: `${buildLocaleInstruction(siteLocale)}\nRewrite the provided text according to the instruction. Return only the rewritten text, no explanation.`,
          messages: [{ role: "user", content: `Field: ${field}\nInstruction: ${instruction}\nCurrent value: ${currentValue}` }],
          purpose: "mcp.rewrite-field",
        });
        return text.trim();
      },
      async generateContent(collection: string, slug: string, field: string, prompt: string) {
        const { buildLocaleInstruction } = await import("@/lib/ai/locale-prompt");
        const doc = await cms.content.findBySlug(collection, slug);
        const { text } = await aiClient.chat({
          ...mistralModel("mistral-large-latest"),
          maxTokens: 2048,
          system: `${buildLocaleInstruction(siteLocale)}\nYou are a content writer. Generate content for the "${field}" field.\nExisting document: ${JSON.stringify(doc?.data ?? {}, null, 2)}`,
          messages: [{ role: "user", content: prompt }],
          purpose: "mcp.generate-content",
        });
        return text;
      },
      async generateInteractive(title: string, description: string) {
        const { text: raw } = await aiClient.chat({
          ...mistralModel("mistral-large-latest"),
          maxTokens: 8192,
          system: `You are an expert HTML/CSS/JavaScript developer. Generate a COMPLETE, self-contained HTML document. ALL CSS inline in <style>, ALL JS inline in <script>. NO external dependencies. Responsive, dark mode support. Start with <!DOCTYPE html>, end with </html>.`,
          messages: [{ role: "user", content: `Create: ${title}\n\n${description}` }],
          purpose: "mcp.generate-interactive",
        });
        const fenceMatch = raw.match(/```html\s*([\s\S]*?)```/);
        if (fenceMatch) return fenceMatch[1].trim();
        const docMatch = raw.match(/(<!DOCTYPE html[\s\S]*<\/html>)/i);
        if (docMatch) return docMatch[1];
        return raw;
      },
    };
  }

  // ── Admin Services (ALL cookie-free — use resolved dataDir) ─────
  const { FilesystemMediaAdapter } = await import("@/lib/media/filesystem");

  function createMediaAdapter() {
    return new FilesystemMediaAdapter(uploadDir, dataDir);
  }

  async function readMediaMetaDirect(): Promise<Array<{ key: string; aiCaption?: string; aiAlt?: string; aiTags?: string[]; tags?: string[]; exif?: any; [k: string]: any }>> {
    const data = await readJson<any[]>("media-meta.json");
    return data ?? [];
  }

  const services: AdminServices = {
    // ── Site Config (direct file I/O) ────────────────────────────
    async readSiteConfig() {
      const stored = await readJson<Record<string, unknown>>("site-config.json");
      // Security W49 H2: the same name-based redaction as the web route (was 8 named keys).
      return redactSiteConfigForMcp(stored);
    },

    async writeSiteConfig(patch: Record<string, unknown>) {
      const existing = await readJson<Record<string, unknown>>("site-config.json") ?? {};
      const next = { ...existing, ...patch };
      await writeJson("site-config.json", next);
      return redactSiteConfigForMcp(next); // never echo a stored secret back to the caller
    },

    // ── Media (direct adapter — no getActiveSitePaths) ───────────
    async listMedia(type: string, limit: number) {
      const adapter = createMediaAdapter();
      const meta = await readMediaMetaDirect();
      const files = await adapter.listMedia();
      const metaMap = new Map(meta.map(m => [m.key, m]));
      let filtered = files.filter(f => !/-\d+w\.webp$/i.test(f.name));
      if (type !== "all") filtered = filtered.filter(f => f.mediaType === type);
      filtered = filtered.slice(0, Math.min(limit, 200));
      if (filtered.length === 0) return "No files found.";
      return filtered.map(f => {
        const key = f.folder ? `${f.folder}/${f.name}` : f.name;
        const m = metaMap.get(key);
        const parts = [`- ${f.name} (${f.mediaType}, ${Math.round(f.size / 1024)}KB)`, `  URL: ${f.url}`];
        if (m?.aiCaption) parts.push(`  Caption: ${m.aiCaption}`);
        if (m?.aiTags?.length) parts.push(`  Tags: ${m.aiTags.join(", ")}`);
        if (m?.tags?.length) parts.push(`  User tags: ${m.tags.join(", ")}`);
        return parts.join("\n");
      }).join("\n\n");
    },

    async searchMedia(query: string, type: string, limit: number) {
      const adapter = createMediaAdapter();
      const meta = await readMediaMetaDirect();
      const files = await adapter.listMedia();
      const metaMap = new Map(meta.map(m => [m.key, m]));
      const q = query.toLowerCase();
      const scored = files
        .filter(f => !/-\d+w\.webp$/i.test(f.name))
        .filter(f => type === "all" || f.mediaType === type)
        .map(f => {
          const key = f.folder ? `${f.folder}/${f.name}` : f.name;
          const m = metaMap.get(key);
          let score = 0;
          if (f.name.toLowerCase().includes(q)) score += 3;
          if (m?.aiCaption?.toLowerCase().includes(q)) score += 5;
          if (m?.aiTags?.some((t: string) => t.toLowerCase().includes(q))) score += 4;
          if (m?.tags?.some((t: string) => t.toLowerCase().includes(q))) score += 6;
          return { file: f, meta: m, score };
        })
        .filter(s => s.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.min(limit, 50));
      if (scored.length === 0) return `No media matching "${query}".`;
      return scored.map(({ file: f, meta: m }) => {
        const parts = [`- ${f.name} (${f.mediaType})`, `  URL: ${f.url}`];
        if (m?.aiCaption) parts.push(`  Caption: ${m.aiCaption}`);
        if (m?.tags?.length) parts.push(`  User tags: ${m.tags.join(", ")}`);
        if (m?.aiTags?.length) parts.push(`  AI tags: ${m.aiTags.join(", ")}`);
        return parts.join("\n");
      }).join("\n\n");
    },

    async listTrashedMedia() {
      const adapter = createMediaAdapter();
      return await adapter.listTrashed();
    },

    async deleteTrashedMedia() {
      const adapter = createMediaAdapter();
      const trashed = await adapter.listTrashed();
      let deleted = 0;
      for (const m of trashed) {
        await adapter.deleteFile(m.folder, m.name);
        deleted++;
      }
      return deleted;
    },

    // ── Agents (direct file I/O) ─────────────────────────────────
    async listAgents() {
      const agentsDir = path.join(dataDir, "agents");
      try {
        const files = await fs.readdir(agentsDir);
        const agents = [];
        for (const f of files) {
          if (!f.endsWith(".json")) continue;
          try {
            const raw = await fs.readFile(path.join(agentsDir, f), "utf-8");
            agents.push(JSON.parse(raw));
          } catch { /* skip */ }
        }
        return agents.sort((a: any, b: any) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
      } catch {
        return [];
      }
    },

    async createAgent(opts: Record<string, unknown>) {
      const agentsDir = path.join(dataDir, "agents");
      await fs.mkdir(agentsDir, { recursive: true });
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      const agent = {
        id,
        name: String(opts.name ?? ""),
        role: String(opts.role ?? "custom"),
        systemPrompt: String(opts.systemPrompt ?? ""),
        targetCollections: (opts.targetCollections as string[]) ?? ["posts"],
        active: true,
        behavior: { temperature: 50, formality: 50, verbosity: 50 },
        tools: { webSearch: false, internalDatabase: true },
        autonomy: "draft",
        schedule: { enabled: false, frequency: "manual", time: "09:00", maxPerRun: 1 },
        fieldDefaults: {},
        createdAt: now,
        updatedAt: now,
      };
      await fs.writeFile(path.join(agentsDir, `${id}.json`), JSON.stringify(agent, null, 2));
      return agent;
    },

    async runAgent(agentId: string, prompt: string, collection?: string) {
      // runAgent is complex (calls AI APIs) — use internal HTTP endpoint
      const baseUrl = process.env.NEXTAUTH_URL || `http://localhost:${process.env.PORT || 3010}`;
      const serviceToken = resolveJwtSecret();
      const res = await fetch(`${baseUrl}${internalApiPath("cms", "agents", agentId, "run")}`, {
        method: "POST",
        headers: internalCallHeaders(serviceToken, { orgId: resolved.orgId, siteId: resolved.siteId }),
        body: JSON.stringify({ prompt, collection }),
      });
      if (!res.ok) throw new Error("Agent run failed");
      return await res.json();
    },

    // ── Curation Queue (direct file I/O) ─────────────────────────
    async listCurationQueue(status?: string) {
      const queue = await readJson<any[]>("curation-queue.json") ?? [];
      const filtered = status ? queue.filter((i: any) => i.status === status) : queue;
      const stats: Record<string, number> = {};
      for (const item of queue) {
        const s = item.status ?? "ready";
        stats[s] = (stats[s] ?? 0) + 1;
      }
      return { items: filtered, stats };
    },

    async approveQueueItem(id: string, asDraft: boolean) {
      const queue = await readJson<any[]>("curation-queue.json") ?? [];
      const item = queue.find((i: any) => i.id === id);
      if (!item) throw new Error("Queue item not found");
      item.status = asDraft ? "approved" : "published";
      item.reviewedAt = new Date().toISOString();
      await writeJson("curation-queue.json", queue);

      // Create document in CMS
      if (item.data && item.collection) {
        await cms.content.create(item.collection, {
          data: item.data,
          slug: item.slug,
          status: asDraft ? "draft" : "published",
        });
      }
      return item;
    },

    async rejectQueueItem(id: string, feedback: string) {
      const queue = await readJson<any[]>("curation-queue.json") ?? [];
      const item = queue.find((i: any) => i.id === id);
      if (!item) throw new Error("Queue item not found");
      item.status = "rejected";
      item.feedback = feedback;
      item.reviewedAt = new Date().toISOString();
      await writeJson("curation-queue.json", queue);
      return item;
    },

    // ── Deploy (direct file I/O for history, internal API for trigger) ─
    async triggerDeploy() {
      // Deploy is very complex (Fly.io, Vercel, Netlify, GH Pages) — use internal HTTP
      const baseUrl = process.env.NEXTAUTH_URL || `http://localhost:${process.env.PORT || 3010}`;
      const serviceToken = resolveJwtSecret();
      const res = await fetch(`${baseUrl}/api/admin/deploy`, {
        method: "POST",
        headers: internalCallHeaders(serviceToken, { orgId: resolved.orgId, siteId: resolved.siteId }),
      });
      if (!res.ok) throw new Error("Deploy failed");
      return await res.json();
    },

    async listDeploys() {
      const log = await readJson<any[]>("deploy-log.json");
      return log ?? [];
    },

    // ── Revisions (direct file I/O) ──────────────────────────────
    async listRevisions(collection: string, slug: string) {
      const revPath = revisionsFileFor(projectDir, collection, slug); // throws on unsafe ids (F214)
      try {
        const raw = await fs.readFile(revPath, "utf-8");
        return JSON.parse(raw);
      } catch {
        return [];
      }
    },

    // ── Link Check (direct file I/O) ─────────────────────────────
    async readLinkCheckResult() {
      return await readJson("link-check-result.json");
    },

    // ── Backup (direct file I/O for create) ──────────────────────
    async createBackup() {
      // Backup is complex (zip creation) — use internal HTTP
      const baseUrl = process.env.NEXTAUTH_URL || `http://localhost:${process.env.PORT || 3010}`;
      const serviceToken = resolveJwtSecret();
      const res = await fetch(`${baseUrl}/api/admin/backups`, {
        method: "POST",
        headers: internalCallHeaders(serviceToken, { orgId: resolved.orgId, siteId: resolved.siteId }),
        body: JSON.stringify({ trigger: "manual" }),
      });
      if (!res.ok) throw new Error("Backup failed");
      return await res.json();
    },

    // ── Translation (internal HTTP — these endpoints handle their own site resolution) ─
    async translateDocument(collection: string, slug: string, targetLocale: string, publish: boolean) {
      const baseUrl = process.env.NEXTAUTH_URL || `http://localhost:${process.env.PORT || 3010}`;
      const serviceToken = resolveJwtSecret();
      const res = await fetch(`${baseUrl}${internalApiPath("cms", collection, slug, "translate")}`, {
        method: "POST",
        headers: internalCallHeaders(serviceToken, { orgId: resolved.orgId, siteId: resolved.siteId }),
        body: JSON.stringify({ targetLocale, publish }),
      });
      if (!res.ok) { const err = await res.json().catch(() => ({})); throw new Error(err.error ?? "Translation failed"); }
      return await res.json();
    },

    async translateSite(targetLocale: string, publish: boolean) {
      const baseUrl = process.env.NEXTAUTH_URL || `http://localhost:${process.env.PORT || 3010}`;
      const serviceToken = resolveJwtSecret();
      const res = await fetch(`${baseUrl}/api/admin/translate-bulk`, {
        method: "POST",
        headers: internalCallHeaders(serviceToken, { orgId: resolved.orgId, siteId: resolved.siteId }),
        body: JSON.stringify({ targetLocale, publish }),
      });
      if (!res.ok) throw new Error("Bulk translation failed");
      const text = await res.text();
      const lines = text.trim().split("\n").map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
      const results = lines.filter((l: any) => l.type === "result");
      const errors = lines.filter((l: any) => l.type === "error");
      return { translated: results.length, errors: errors.length, details: results.map((r: any) => `${r.collection}/${r.slug}`) };
    },
  };

  const sessionId = crypto.randomUUID();
  const origin = request.headers.get("origin") ?? request.nextUrl.origin;
  const messageUrl = `${origin}/api/mcp/admin/message?sessionId=${sessionId}`;
  const transport = new NextSSETransport(sessionId, messageUrl);
  registerTransportSession(transport);
  mcpAdminSessions.add(sessionId); // Security W53 L6

  const server = createAdminMcpServer({
    content: cms.content,
    config,
    scopes: resolved.scopes,
    actor: `${resolved.label} (${resolved.orgId}/${resolved.siteId})`,
    ai,
    services,
  });

  await server.connect(transport);

  return new Response(transport.stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no",
      "X-MCP-Session-Id": sessionId,
    },
  });
}
