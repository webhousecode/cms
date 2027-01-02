/**
 * Node.js-only instrumentation — imported dynamically by instrumentation.ts.
 * Separated to prevent Next.js Edge Runtime compile warnings about fs/path/nanoid.
 *
 * 1. Auto-publishes scheduled documents every minute.
 * 2. Runs due AI agents based on their schedules every 5 minutes.
 * 3. Updates calendar snapshot every 5 minutes.
 * 4. Runs link checker on a configurable schedule (LINK_CHECK_SCHEDULE=daily|weekly).
 */

// ── 1. Scheduled document publishing (every 60s) ──────────────
async function publishTick() {
  try {
    const { getAdminCms, getAdminConfig, getAdminCmsForSite, getAdminConfigForSite } = await import("./lib/cms");
    const { loadRegistry } = await import("./lib/site-registry");
    const registry = await loadRegistry();

    // Collect all site instances to check (default + all registered)
    const sites: { cms: any; config: any; orgId: string; siteId: string }[] = [];

    if (!registry) {
      // Single-site mode
      const [cms, config] = await Promise.all([getAdminCms(), getAdminConfig()]);
      sites.push({ cms, config, orgId: "", siteId: "default" });
    } else {
      for (const org of registry.orgs) {
        for (const site of org.sites) {
          try {
            const [cms, config] = await Promise.all([
              getAdminCmsForSite(org.id, site.id),
              getAdminConfigForSite(org.id, site.id),
            ]);
            if (cms && config) sites.push({ cms, config, orgId: org.id, siteId: site.id });
          } catch { /* skip sites that fail to init */ }
        }
      }
    }

    const { notifySchedulerEvents } = await import("./lib/scheduler-notify");
    const { readSiteConfigForSite } = await import("./lib/site-config");
    const { appendSchedulerEvents } = await import("./lib/scheduler-log");
    const { getSiteDataDir } = await import("./lib/site-paths");
    const { emitSchedulerEvents } = await import("./lib/scheduler-bus");

    for (const { cms, config, orgId, siteId } of sites) {
      const collections = config.collections.map((c: any) => c.name);
      const actions = await cms.content.publishDue(collections);
      if (actions.length > 0) {
        const pub = actions.filter((a: any) => a.action === "published");
        const unpub = actions.filter((a: any) => a.action === "unpublished");
        if (pub.length > 0) console.log(`[cron:${orgId}/${siteId}] auto-published ${pub.length}:`, pub.map((p: any) => `${p.collection}/${p.slug}`).join(", "));
        if (unpub.length > 0) console.log(`[cron:${orgId}/${siteId}] auto-unpublished ${unpub.length}:`, unpub.map((p: any) => `${p.collection}/${p.slug}`).join(", "));

        // Push to SSE bus for instant UI updates + write to log file for history
        const now = new Date().toISOString();
        const logEvents = actions.map((a: any, i: number) => ({
          id: `evt-${Date.now()}-${i}`,
          collection: a.collection,
          slug: a.slug,
          action: a.action as "published" | "unpublished",
          title: a.title ?? a.slug,
          timestamp: now,
          orgId,
          siteId,
        }));
        emitSchedulerEvents(logEvents);
        try {
          const dataDir = await getSiteDataDir(orgId, siteId);
          if (dataDir) {
            await appendSchedulerEvents(logEvents, dataDir);
          }
        } catch { /* non-critical */ }

        // Send webhook with site-specific config + enriched context
        const siteConfig = orgId ? await readSiteConfigForSite(orgId, siteId).catch(() => null) : null;
        const org = registry?.orgs.find((o: any) => o.id === orgId);
        const site = org?.sites.find((s: any) => s.id === siteId);
        const port = process.env.PORT ?? "3010";
        const instanceUrl = `localhost:${port}`; // i18n-ignore: host:port value
        const enriched = actions.map((a: any) => ({
          ...a,
          title: a.title ?? a.slug,
          orgId, orgName: org?.name, siteId, siteName: site?.name, instanceUrl,
        }));
        notifySchedulerEvents(enriched, siteConfig ?? undefined).catch(() => {});
      }
    }
  } catch (err) {
    console.error("[cron] publishDue error:", err);
  }
}

// ── 2. AI agent scheduler (every 5 minutes) ───────────────────
async function agentTick() {
  try {
    const { runScheduledAgents } = await import("./lib/scheduler");
    const result = await runScheduledAgents();
    if (result.ran.length > 0) {
      console.log(`[scheduler] Ran agents: ${result.ran.join(", ")}`);
    }
    if (result.errors.length > 0) {
      console.error(`[scheduler] Errors: ${result.errors.join("; ")}`);
    }
  } catch (err) {
    console.error("[scheduler] fatal:", err);
  }
}

// ── 3. Tools scheduler — backup + link check (every 5 minutes) ──
async function toolsTick() {
  try {
    const { runToolsScheduler } = await import("./lib/tools-scheduler");
    const result = await runToolsScheduler();
    if (result.backupRan) console.log("[tools-scheduler] Backup completed");
    if (result.linkCheckRan) console.log("[tools-scheduler] Link check completed");
    if (result.errors.length > 0) console.error(`[tools-scheduler] Errors: ${result.errors.join("; ")}`);
  } catch (err) {
    console.error("[tools-scheduler] fatal:", err);
  }
}

// ── 4. Calendar snapshot (every 5 minutes) ──────────────────
async function snapshotTick() {
  try {
    const { updateScheduledSnapshot } = await import("./lib/scheduled-snapshot");
    await updateScheduledSnapshot();
  } catch (err) {
    console.error("[snapshot] error:", err);
  }
}

// ── 5. Conversation retention (F188.5, hourly; sweeps at most once a day) ──
// Its own tick rather than a step inside the tools scheduler: that loop skips a
// site with backup AND link-check off, and opting out of backups is not opting
// out of a data-protection promise.
async function conversationRetentionTick() {
  try {
    const { runConversationRetention } = await import("./lib/conversations/retention");
    const result = await runConversationRetention();
    if (result.redacted > 0) {
      console.log(`[conversation-retention] text removed from ${result.redacted} conversation(s) across ${result.sitesSwept} site(s)`);
    }
    if (result.errors.length > 0) {
      console.error(`[conversation-retention] errors: ${result.errors.join("; ")}`);
    }
  } catch (err) {
    console.error("[conversation-retention] fatal:", err);
  }
}

// ── 0. Deploy self-report (F019 upmetrics deploy-observe) ─────
// One fire-and-forget POST on healthy boot. deploy_id = git sha → upmetrics
// upserts on (project, deploy_id), so re-boots of the same image self-dedupe
// (a plain machine restart re-reports the same sha = no new deploy event).
// Never throws into boot; absent key/sha (e.g. local dev) → no-op.
async function reportDeploy() {
  const key = process.env.UPMETRICS_API_KEY;
  const sha = process.env.GIT_SHA;
  if (!key || !sha) return;
  const base = process.env.UPMETRICS_BASE_URL || "https://upmetrics.org";
  try {
    await fetch(`${base}/api/deploys`, {
      method: "POST",
      headers: { "X-Upmetrics-Key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        site: "webhouse.app",
        deploy_id: sha,
        status: "success",
        sha,
        version: sha.slice(0, 7),
        originator: "cms",
        provider: "fly",
      }),
    });
    console.log(`[deploy-observe] reported deploy ${sha.slice(0, 7)} to upmetrics`);
  } catch (err) {
    console.warn("[deploy-observe] deploy report failed (non-fatal):", err instanceof Error ? err.message : err);
  }
}

export function startSchedulers() {
  // 0. Error reporting FIRST — before any tick can throw. The SDK installs the
  // process-level unhandledRejection/uncaughtException handlers here, which is
  // what catches a scheduler blowing up in the background. Everything below
  // this line was unmonitored until 25 Aug 2026.
  void import("./lib/upmetrics-server").then(({ initServerReporting }) => initServerReporting());

  // 0a. Mail delivery gate — complain at boot if production came up gated off.
  // A test can prove the logic; only a boot check catches an ENVIRONMENT that
  // lies (NODE_ENV not exactly "production"), and that failure is otherwise
  // completely silent: mail keeps "succeeding", it just stops reaching anyone
  // outside the allowlist.
  void import("./lib/mailer").then(({ assertMailGateSane }) => assertMailGateSane());

  // 0. Deploy self-report — once, shortly after boot (fire-and-forget)
  setTimeout(() => { void reportDeploy(); }, 5_000);

  // 1. Publish scheduler — first run 10s after startup, then every 60s
  setTimeout(publishTick, 10_000);
  setInterval(publishTick, 60_000);

  // 2. Agent scheduler — first run 2 min after startup, then every 5 min
  setTimeout(agentTick, 2 * 60_000);
  setInterval(agentTick, 5 * 60_000);

  // 3. Tools scheduler — first run 3 min after startup, then every 5 min
  setTimeout(toolsTick, 3 * 60_000);
  setInterval(toolsTick, 5 * 60_000);

  // 4. Calendar snapshot — first run 15s after startup, then every 5 min
  setTimeout(snapshotTick, 15_000);
  setInterval(snapshotTick, 5 * 60_000);

  // 5b. Conversation retention — first run 4 min after startup, then hourly.
  // The sweep itself refuses to run twice within 20 hours per site, so an
  // hourly tick costs a state-file read and nothing else.
  setTimeout(conversationRetentionTick, 4 * 60_000);
  setInterval(conversationRetentionTick, 60 * 60_000);

  // 5. Link checker (daily or weekly, opt-in via env)
  const linkCheckSchedule = process.env.LINK_CHECK_SCHEDULE; // "daily" | "weekly"
  if (linkCheckSchedule === "daily" || linkCheckSchedule === "weekly") {
    async function linkCheckTick() {
      try {
        const { readLinkCheckResult, writeLinkCheckResult } = await import("./lib/link-check-store");

        // Throttle: skip if already checked within the required interval
        const last = await readLinkCheckResult();
        const intervalMs = linkCheckSchedule === "weekly" ? 7 * 86_400_000 : 86_400_000;
        if (last && Date.now() - new Date(last.checkedAt).getTime() < intervalMs) return;

        console.log(`[link-checker] Running scheduled check (${linkCheckSchedule})…`);
        const { runLinkCheck } = await import("./lib/link-check-runner");
        const result = await runLinkCheck();
        await writeLinkCheckResult(result);
        console.log(`[link-checker] ✓ ${result.total} links checked, ${result.broken} broken`);
      } catch (err) {
        console.error("[link-checker] scheduler error:", err);
      }
    }

    // First check 5 minutes after startup, then every hour (throttled by interval)
    setTimeout(linkCheckTick, 5 * 60_000);
    setInterval(linkCheckTick, 60 * 60_000);
  }

  // ── Auto-setup: create admin account on first boot ──────────
  if (process.env.ADMIN_EMAIL) {
    (async () => {
      try {
        const { getUsers, createUser } = await import("./lib/auth");
        const users = await getUsers();
        if (users.length > 0) return;

        const email = process.env.ADMIN_EMAIL!;
        const crypto = await import("crypto");
        // Security W43 H9 — the old kit's default is a known password; never
        // create an admin with it. A random one is logged once instead.
        const given = process.env.ADMIN_PASSWORD;
        const password = given && given !== "changeme" ? given : crypto.randomBytes(16).toString("hex");
        if (!given || given === "changeme") console.log(`[setup] admin ${process.env.ADMIN_EMAIL} created with a generated password: ${password}`); // i18n-ignore: operator boot log
        const name = email.split("@")[0].replace(/[._-]/g, " ").replace(/\b\w/g, c => c.toUpperCase());
        const user = await createUser(email, password, name, { role: "admin", source: "local" });

        // Also add to team.json so RBAC grants write access
        try {
          const { addTeamMember } = await import("./lib/team");
          await addTeamMember(user.id, "admin");
        } catch { /* team.ts may not be available in all contexts */ }

        console.log(`\n  ✓ Admin account created`);
        console.log(`    Email: ${email}`);
        if (!process.env.ADMIN_PASSWORD) {
          console.log(`    Password: ${password}`);
          console.log(`    ⚠ Change this after first login!`);
        }
        console.log(``);
      } catch (err) {
        console.error("[auto-setup] Failed to create admin:", err);
      }
    })();
  }
}
