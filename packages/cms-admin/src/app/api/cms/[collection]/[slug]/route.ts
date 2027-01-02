import { getAdminCms, getAdminConfig } from "@/lib/cms";
import { checkDocumentSchema, type SchemaCheckField } from "@/lib/document-schema";
import { coerceNumberFields } from "@/lib/number-fields";
import { saveRevision } from "@/lib/revisions";
import { removeQueueItemsBySlug } from "@/lib/curation";
import { dispatchRevalidation } from "@/lib/revalidation";
import { getActiveSiteEntry } from "@/lib/site-paths";
import { getSiteRole, getSessionWithSiteRole } from "@/lib/require-role";
import { fireContentEvent } from "@/lib/webhook-events";
import { GitHubStorageAdapter } from "@webhouse/cms";
import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/permissions";
import type { NextRequest } from "next/server";
import { withSiteContext } from "@/lib/site-context";
import { loadRegistry, findSiteOrgId } from "@/lib/site-registry";
import { originAllowed, siteOrigins } from "@/lib/cors-origin";
import { serverError } from "@/lib/upmetrics-server";
import { invalidateQuickCacheOnWrite } from "@/lib/chat/quick-prewarm";
import { getServerTSafe } from "@/i18n/server";

/**
 * Token-based callers pass `?site=<id>` because they have no admin
 * cookies. Without this wrapper every nested call (getAdminCms,
 * getActiveSiteEntry, dispatchRevalidation) falls back to
 * registry.defaultSiteId — same bug that hit /api/cms/{collection} POST
 * (commit 61adbd71). Apply identical pattern here for PATCH/PUT/DELETE/
 * action-POST.
 */
async function resolveSiteCtx(siteId: string | null): Promise<{ orgId: string; siteId: string } | null> {
  if (!siteId) return null;
  const registry = await loadRegistry();
  if (!registry) return null;
  const orgId = findSiteOrgId(registry, siteId); // F208: ambiguous → null
  if (orgId) return { orgId, siteId };
  return null;
}

async function runScoped<T>(req: NextRequest, fn: () => Promise<T>): Promise<T | Response> {
  const overrideSite = req.nextUrl.searchParams.get("site");
  if (!overrideSite) return fn();
  const ctx = await resolveSiteCtx(overrideSite);
  if (!ctx) return NextResponse.json({ error: (await getServerTSafe())("errCms.shared.siteNotFoundId", { site: overrideSite }) }, { status: 404 });
  return withSiteContext(ctx, fn);
}

/**
 * F157.1 — CORS for the inline-edit package's direct browser calls (GET to
 * fetch-before-merge, PATCH to save). Mirrors forms/[name]/route.ts's
 * previewSiteUrl-reflecting allowlist exactly — same site config field, same
 * "no new config" reuse. POST/DELETE are unaffected (not used by inline-edit,
 * cms-admin's own UI calls those same-origin).
 */
function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, PATCH, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
  };
  if (originAllowed(origin, allowed)) {
    headers["Access-Control-Allow-Origin"] = origin!;
  }
  return headers;
}

async function getAllowedOrigins(): Promise<string[]> {
  const origins: string[] = [];
  try {
    const { readSiteConfig } = await import("@/lib/site-config");
    origins.push(...siteOrigins(await readSiteConfig()));
  } catch { /* no site config */ }
  if (process.env.NODE_ENV !== "production") {
    origins.push("http://localhost:3000", "http://localhost:3009", "http://localhost:3011", "https://localhost:3010");
  }
  return origins;
}

/** OPTIONS — CORS preflight for the inline-edit package's cross-origin GET/PATCH. */
export async function OPTIONS(req: NextRequest) {
  const origin = req.headers.get("origin");
  const allowed = await getAllowedOrigins();
  return new NextResponse(null, { status: 204, headers: corsHeaders(origin, allowed) });
}

/** Check if deployOnSave is enabled (lightweight, no deploy) */
async function checkDeployOnSave(): Promise<boolean> {
  try {
    const { readSiteConfig } = await import("@/lib/site-config");
    const config = await readSiteConfig();
    return !!config.deployOnSave;
  } catch { return false; }
}

/**
 * Fire-and-forget: auto-deploy on save.
 *
 * Instant Content Deployment: if the site has a revalidateUrl AND
 * the revalidation webhook succeeded, skip the full deploy pipeline.
 * Content is already live via ISR in ~2 seconds.
 *
 * Only triggers a full deploy (Docker build etc.) when:
 * - No revalidateUrl is configured, OR
 * - The revalidation webhook failed/wasn't dispatched
 */
async function dispatchAutoDeployOnSave(revalidationDispatched: boolean) {
  const { readSiteConfig } = await import("@/lib/site-config");
  const config = await readSiteConfig();
  if (!config.deployOnSave) return;

  // If content was already pushed via revalidation webhook → skip full deploy
  if (revalidationDispatched) {
    console.log("[auto-deploy] Skipped — content pushed via Instant Content Deployment (revalidation webhook)");
    return;
  }

  const { triggerDeploy } = await import("@/lib/deploy-service");
  console.log("[auto-deploy] No revalidation endpoint — triggering full deploy...");
  const result = await triggerDeploy();
  console.log(`[auto-deploy] ${result.status}${result.error ? ` — ${result.error}` : ""}`);
}

/**
 * 404 when the collection does not exist on this site, instead of letting the
 * engine's `getCollection()` throw into the catch-all and become a 500.
 *
 * Measured on production 2026-08-26: an unknown SLUG answered 404 correctly,
 * while an unknown COLLECTION answered 500 "Internal error". Since F171 the
 * server reports its 500s, so every typo, stale bookmark and crawler probe was
 * raising a FALSE error report — the noise that makes an ops surface stop being
 * read, which hides real failures more thoroughly than having no reporting at
 * all. Reported by the sanne session, who hit it as /api/cms/sites/<slug>.
 *
 * Only this one lookup is reclassified. Anything else that throws stays a 500
 * and stays reported; the point is to stop lying about which kind of error it
 * is, not to go quiet.
 */
async function collectionMissing(collection: string, cors: HeadersInit): Promise<NextResponse | null> {
  const config = await getAdminConfig();
  if (config.collections.some((c) => c.name === collection)) return null;
  return NextResponse.json({ error: (await getServerTSafe())("errCms.shared.collectionNotFound") }, { status: 404, headers: cors });
}

type Ctx = { params: Promise<{ collection: string; slug: string }> };

export async function GET(req: NextRequest, { params }: Ctx) {
  const cors = corsHeaders(req.headers.get("origin"), await getAllowedOrigins());
  const result = await runScoped(req, async () => {
    try {
      // Security W43 H2→K — reading a document needs membership on the site
      // it belongs to; any signed-in user could read any tenant's drafts with
      // ?site=. Every member role (viewer too) holds content.read.
      const denied = await requirePermission("content.read");
      if (denied) return new NextResponse(denied.body, { status: denied.status, headers: { ...Object.fromEntries(denied.headers), ...cors } });
      const { collection, slug } = await params;
      const missing = await collectionMissing(collection, cors);
      if (missing) return missing;
      const cms = await getAdminCms();
      const doc = await cms.content.findBySlug(collection, slug);
      if (!doc) return NextResponse.json({ error: (await getServerTSafe())("errCms.shared.notFound") }, { status: 404, headers: cors });
      return NextResponse.json(doc, { headers: cors });
    } catch (err) {
      const { collection, slug } = await params;
      return serverError(err, { route: "GET /api/cms/[collection]/[slug]", collection, slug }, { headers: cors }, await getServerTSafe());
    }
  });
  return result instanceof Response ? result : (result as Response);
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const t = await getServerTSafe();
  const postSession = await getSessionWithSiteRole();
  if (!postSession || !postSession.siteRole || postSession.siteRole === "viewer") {
    return NextResponse.json({ error: t("errCms.shared.noWriteAccess") }, { status: 403 });
  }
  const result = await runScoped(req, async () => {
  try {
    const { collection, slug } = await params;
    const missing = await collectionMissing(collection, {});
    if (missing) return missing;
    const body = await req.json() as { action?: string };
    const cms = await getAdminCms();

    // Set Git commit author
    if (cms.storage instanceof GitHubStorageAdapter) {
      cms.storage.setCommitAuthor(postSession.name, postSession.email);
    }

    if (body.action === "restore") {
      const doc = await cms.content.findBySlug(collection, slug);
      if (!doc) return NextResponse.json({ error: t("errCms.shared.notFound") }, { status: 404 });
      const restoredData = { ...doc.data };
      delete restoredData._trashedAt;
      await cms.content.update(collection, doc.id, {
        status: "draft",
        data: restoredData,
      });
      const updated = await cms.content.findBySlug(collection, slug);

      // Dispatch revalidation on restore
      const site = await getActiveSiteEntry().catch(() => null);
      if (site?.revalidateUrl) {
        const config = await getAdminConfig();
        const col = config.collections.find((c) => c.name === collection);
        const urlPrefix = (col as { urlPrefix?: string })?.urlPrefix;
        dispatchRevalidation(site, { collection, slug, action: "updated", document: updated }, urlPrefix).catch(() => {});
      }

      // F35 — fire content webhook
      fireContentEvent("restored", collection, slug, updated ?? undefined, `user:${postSession.email}`).catch(() => {}); // i18n-ignore: webhook actor id

      await invalidateQuickCacheOnWrite(); // F158: doc restored → refresh overview/drafts
      return NextResponse.json(updated);
    }

    if (body.action === "clone") {
      const original = await cms.content.findBySlug(collection, slug);
      if (!original) return NextResponse.json({ error: t("errCms.shared.notFound") }, { status: 404 });

      // Find an unused slug: <slug>-copy, <slug>-copy-2, etc.
      let newSlug = `${slug}-copy`; // i18n-ignore: slug, not prose
      let existing = await cms.content.findBySlug(collection, newSlug);
      let n = 2;
      while (existing) {
        newSlug = `${slug}-copy-${n}`;
        existing = await cms.content.findBySlug(collection, newSlug);
        n++;
      }

      const cloned = await cms.content.create(collection, {
        slug: newSlug,
        status: "draft",
        data: { ...original.data },
        ...(original.locale ? { locale: original.locale } : {}),
      });

      // F35 — fire content webhook
      fireContentEvent("cloned", collection, newSlug, cloned, `user:${postSession.email}`).catch(() => {}); // i18n-ignore: webhook actor id

      await invalidateQuickCacheOnWrite(); // F158: doc cloned → refresh overview/drafts
      return NextResponse.json(cloned);
    }

    return NextResponse.json({ error: t("errCms.shared.unknownAction") }, { status: 400 });
  } catch (err) {
    console.error(err);
    return serverError(err, { route: "POST /api/cms/[collection]/[slug]" }, undefined, t);
  }
  });
  return result instanceof Response ? result : (result as Response);
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const t = await getServerTSafe();
  const cors = corsHeaders(req.headers.get("origin"), await getAllowedOrigins());
  const session = await getSessionWithSiteRole();
  if (!session || !session.siteRole || session.siteRole === "viewer") {
    return NextResponse.json({ error: t("errCms.shared.noWriteAccess") }, { status: 403, headers: cors });
  }
  const result = await runScoped(req, async () => {
  try {
    const { collection, slug } = await params;
    const missing = await collectionMissing(collection, cors);
    if (missing) return missing;
    const body = await req.json() as { data?: Record<string, unknown>; status?: string; locale?: string; translationOf?: string | null; translationGroup?: string; publishAt?: string | null; unpublishAt?: string | null; slug?: string };
    const cms = await getAdminCms();

    // Set Git commit author to the actual editor (not the service token owner)
    if (cms.storage instanceof GitHubStorageAdapter) {
      cms.storage.setCommitAuthor(session.name, session.email);
    }

    const doc = await cms.content.findBySlug(collection, slug);
    if (!doc) return NextResponse.json({ error: t("errCms.shared.notFound") }, { status: 404, headers: cors });

    // Validate new slug if provided
    if (body.slug !== undefined && body.slug !== slug) {
      const existing = await cms.content.findBySlug(collection, body.slug);
      if (existing) return NextResponse.json({ error: t("errCms.document.slugExists") }, { status: 409, headers: cors });
    }

    // Save revision snapshot before overwriting
    await saveRevision(collection, doc).catch(() => { /* non-fatal */ });

    const nextStatus = (body.status as string) ?? doc.status;
    // Manually publishing clears any pending schedule
    const publishAt = nextStatus === "published" ? null : body.publishAt;

    // F174 — validate the MERGED state, never the request. A PATCH is partial:
    // an edit that touches one field does not resend the rest, so checking the
    // body would reject every partial edit of a perfectly valid document. The
    // storage adapter merges ({...existing.data, ...input.data}), so this is
    // what will actually be stored.
    const colDef = (await getAdminConfig()).collections.find((c) => c.name === collection);
    // A number field holds a number: a clean numeric string becomes one before it is checked and stored.
    const coercedBodyData = body.data
      ? coerceNumberFields((colDef?.fields ?? []) as SchemaCheckField[], body.data as Record<string, unknown>)
      : undefined;
    const mergedForCheck = { ...(doc.data ?? {}), ...(coercedBodyData ?? {}) } as Record<string, unknown>;
    // F177 — the select half is judged on what THIS write carries, not on the
    // merge: a bad value stored earlier must not block an unrelated edit today.
    const schemaCheck = checkDocumentSchema(
      ((colDef?.fields ?? []) as SchemaCheckField[]),
      mergedForCheck,
      (coercedBodyData ?? {}) as Record<string, unknown>,
      nextStatus,
      t,
    );
    if (!schemaCheck.ok) {
      return NextResponse.json(
        { error: schemaCheck.errors.join(", "), fields: schemaCheck.errors },
        { status: 400, headers: cors },
      );
    }

    // Track who made this edit
    const editedData = {
      ...(coercedBodyData ?? doc.data),
      _lastEditedBy: { userId: session.userId, name: session.name, email: session.email, at: new Date().toISOString() },
    };

    await cms.content.update(collection, doc.id, {
      data: editedData,
      status: nextStatus as "draft" | "published" | "archived",
      ...(body.slug !== undefined && { slug: body.slug }),
      ...(body.locale !== undefined && { locale: body.locale }),
      ...(body.translationOf !== undefined && { translationOf: body.translationOf ?? undefined }),
      ...(body.translationGroup !== undefined && { translationGroup: body.translationGroup }),
      ...("publishAt" in body || nextStatus === "published" ? { publishAt } : {}),
      ...("unpublishAt" in body ? { unpublishAt: body.unpublishAt } : {}),
    });

    // F61: audit
    try {
      const { logDocumentPublished, logDocumentTrashed, logDocumentUpdated, auditLog } = await import("@/lib/event-log");
      const title = String((editedData as Record<string, unknown>).title ?? doc.data?.title ?? slug);
      const statusChanged = body.status && body.status !== doc.status;
      const actor = { userId: session.userId, email: session.email, name: session.name };
      const finalSlug = body.slug ?? slug;
      if (statusChanged && nextStatus === "published") {
        await logDocumentPublished(actor, collection, finalSlug, title);
      } else if (statusChanged && nextStatus === "trashed") {
        await logDocumentTrashed(actor, collection, finalSlug, title);
      } else if (statusChanged && nextStatus === "draft" && doc.status === "published") {
        await auditLog("document.unpublished", { type: "user", ...actor }, { type: "document", collection, slug: finalSlug, title });
      } else {
        await logDocumentUpdated(actor, collection, finalSlug, title, body.data ? Object.keys(body.data) : undefined);
      }
    } catch { /* non-fatal */ }

    // If trashing, clean up any pending curation queue entries for this doc
    if (nextStatus === "trashed") {
      await removeQueueItemsBySlug(collection, slug).catch(() => {});
    }

    const newSlug = body.slug ?? slug;
    const updated = await cms.content.findBySlug(collection, newSlug);

    // Dispatch revalidation for sites with revalidateUrl configured (Instant Content Deployment)
    const site = await getActiveSiteEntry().catch(() => null);
    let revalidationOk = false;
    if (site?.revalidateUrl) {
      const config = await getAdminConfig();
      const col = config.collections.find((c) => c.name === collection);
      const urlPrefix = (col as { urlPrefix?: string })?.urlPrefix;
      const action = nextStatus === "published" ? "published" : nextStatus === "trashed" ? "deleted" : "updated";
      // If slug changed, delete the old file on the site first
      if (newSlug !== slug) {
        dispatchRevalidation(site, { collection, slug, action: "deleted" }, urlPrefix).catch(() => {});
      }
      const result = await dispatchRevalidation(site, { collection, slug: newSlug, action, document: updated }, urlPrefix).catch(() => ({ ok: false }));
      revalidationOk = result.ok;
    }

    // Auto-translate on publish / auto-retranslate on update (fire-and-forget)
    // Only trigger for docs in default locale to avoid circular translations
    {
      try {
        const { readSiteConfig } = await import("@/lib/site-config");
        const siteConfig = await readSiteConfig();
        const docLocale = updated?.locale || siteConfig.locales[0] || "";
        // The SITE's default locale, not this document's own. Passing docLocale
        // to the planner below made its "source is not the default locale"
        // guard structurally dead: `sourceLocale !== defaultLocale` compares a
        // value with itself and can never fire. The guard is what stops an
        // English edit translating back into Danish and overwriting it.
        const siteDefaultLocale = siteConfig.defaultLocale || siteConfig.locales[0] || "";
        const isDefaultLocale = docLocale === siteDefaultLocale;
        const targetLocales = isDefaultLocale
          ? siteConfig.locales.filter((l: string) => l !== docLocale)
          : [];
        if (targetLocales.length > 0) {
          const shouldTranslate = siteConfig.autoRetranslateOnUpdate &&
            (nextStatus === "published" || doc.status === "published"); // only when toggle is ON
          if (shouldTranslate) {
            const baseUrl = process.env.NEXTAUTH_URL || `http://localhost:${process.env.PORT || 3010}`;
            const serviceToken = process.env.CMS_JWT_SECRET;
            // F157.14 — an EXISTING sibling gets only the fields this edit
            // touched; a missing one is still created by the whole-document
            // route. The split matters because the whole-document route writes
            // the sibling's `data` wholesale: run it on every inline edit and a
            // hand-polished English sentence is thrown away, silently, the next
            // time anyone fixes a comma on the Danish page — and three edited
            // words cost a full-article model call.
            //
            // The partial path also protects the ADMIN editor, which posts the
            // whole document on save: planChangedFieldTranslation compares each
            // field against what is stored, so an unchanged one is not an edit
            // of it and never reaches the model.
            const { runChangedFieldTranslation } = await import("@/lib/ai/run-changed-field-translation");
            // WHICH TENANT — captured HERE, while the request context is still
            // alive, and carried into the background work explicitly.
            //
            // The translation runs on after this response is decided. Every
            // helper it calls (getAdminCms, getAdminConfig, getActiveSiteEntry)
            // resolves the tenant from cookies, and `cookies()` throws once the
            // request context is gone — whereupon those helpers fall back to the
            // registry's DEFAULT site. That failure is silent and plausible: the
            // translation would be written into, and pushed to, someone else's
            // site instead of erroring. Measured working today on Fly, where the
            // async context does survive; this makes it not depend on that.
            const { loadRegistry } = await import("@/lib/site-registry");
            const { resolveActiveSiteIds } = await import("@/lib/site-paths");
            const { withSiteContext } = await import("@/lib/site-context");
            const reg = await loadRegistry();
            const tenant = reg ? await resolveActiveSiteIds(reg) : null;
            const iTenant = <T,>(fn: () => Promise<T>) =>
              tenant ? withSiteContext(tenant, fn) : fn();
            for (const targetLocale of targetLocales) {
              iTenant(() => runChangedFieldTranslation({
                collection,
                source: updated as never,
                changed: (body.data ?? {}) as Record<string, unknown>,
                previousData: (doc.data ?? {}) as Record<string, unknown>,
                targetLocale,
                defaultLocale: siteDefaultLocale,
                autoRetranslateOnUpdate: true, // gated by shouldTranslate above
                expectSiteId: tenant?.siteId ?? "",
              })
                .then((r) => {
                  if (r.ok) {
                    console.log(`[auto-translate] ${collection}/${newSlug} → ${targetLocale}: ${r.fields?.join(", ")} into ${r.targetSlug}`);
                    return;
                  }
                  // No sibling yet → fall back to the whole-document route,
                  // which creates it. Every other reason is a deliberate
                  // refusal and must NOT trigger a full re-translation.
                  //
                  // A FLAG, not the reason text. The first version matched
                  // `reason.startsWith("no ")`, and three reasons begin that
                  // way — so "no translatable field changed", a deliberate
                  // refusal, re-translated the whole document instead of doing
                  // nothing. Measured in production, not caught by a test.
                  if (!r.missingSibling) {
                    console.log(`[auto-translate] ${collection}/${newSlug} → ${targetLocale}: skipped (${r.reason})`);
                    return;
                  }
                  // ?site= er den ENESTE måde et token-kald kan pege på en
                  // kunde — uden det opløser proxy'en til registrets default.
                  const site = tenant?.siteId ? `?site=${encodeURIComponent(tenant.siteId)}` : ""; // i18n-ignore: URL query string
                  fetch(`${baseUrl}/api/cms/${collection}/${newSlug}/translate${site}`, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "x-cms-service-token": serviceToken || "" },
                    body: JSON.stringify({ targetLocale, publish: false }),
                  }).catch(() => {});
                  console.log(`[auto-translate] ${collection}/${newSlug} → ${targetLocale}: creating the missing sibling`);
                })
                .catch(() => {})); // fire-and-forget: never fail the save
            }
          }
        }
      } catch { /* non-fatal */ }
    }

    // Auto-deploy on save (fire-and-forget)
    // If revalidation webhook succeeded, content is already live — skip full deploy
    const willDeploy = revalidationOk ? false : await checkDeployOnSave();
    dispatchAutoDeployOnSave(revalidationOk).catch(() => {});

    // F35 — fire content lifecycle webhook
    {
      const previousStatus = doc.status;
      let action: "updated" | "published" | "unpublished" | "trashed" = "updated";
      if (nextStatus === "published" && previousStatus !== "published") action = "published";
      else if (nextStatus === "trashed") action = "trashed";
      else if (previousStatus === "published" && nextStatus === "draft") action = "unpublished";
      fireContentEvent(action, collection, newSlug, updated ?? undefined, `user:${session.email}`).catch(() => {}); // i18n-ignore: webhook actor id
    }

    await invalidateQuickCacheOnWrite(); // F158: content changed → refresh overview/drafts
    return NextResponse.json({ ...updated, _deployTriggered: willDeploy }, { headers: cors });
  } catch (err) {
    console.error(err);
    // PATCH is the SAVE path — every inline edit and every document save lands
    // here — and it was the one verb that answered 500 without reporting it.
    // F171 turned server reporting on, and the route that matters most stayed
    // invisible: a failing save showed the editor a red pill and left no trace
    // anywhere an operator looks. Found 2026-08-26 while fixing F157.12, by a
    // test that asserted all four verbs report and found only three did.
    const { collection, slug } = await params;
    return serverError(err, { route: "PATCH /api/cms/[collection]/[slug]", collection, slug }, { headers: cors }, t);
  }
  });
  return result instanceof Response ? result : (result as Response);
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const t = await getServerTSafe();
  const delSession = await getSessionWithSiteRole();
  if (!delSession || !delSession.siteRole || delSession.siteRole === "viewer") {
    return NextResponse.json({ error: t("errCms.shared.noWriteAccess") }, { status: 403 });
  }
  const result = await runScoped(req, async () => {
  try {
    const { collection, slug } = await params;
    const missing = await collectionMissing(collection, {});
    if (missing) return missing;
    const permanent = req.nextUrl.searchParams.get("permanent") === "true";
    // Security W53 — deleting for good is the trash permission's, not the ordinary delete's.
    if (permanent) {
      const denied = await requirePermission("content.trash.empty");
      if (denied) return denied;
    }
    const cms = await getAdminCms();
    const doc = await cms.content.findBySlug(collection, slug);
    if (!doc) return NextResponse.json({ error: t("errCms.shared.notFound") }, { status: 404 });

    if (permanent) {
      await cms.content.delete(collection, doc.id);
    } else {
      // Move to trash
      await cms.content.update(collection, doc.id, {
        status: "trashed" as any,
        data: { ...doc.data, _trashedAt: new Date().toISOString() },
      });
    }

    // F61: audit
    try {
      const { logDocumentDeleted, logDocumentTrashed } = await import("@/lib/event-log");
      const actor = { userId: delSession.userId, email: delSession.email, name: delSession.name };
      const title = String(doc.data?.title ?? slug);
      if (permanent) {
        await logDocumentDeleted(actor, collection, slug, title);
      } else {
        await logDocumentTrashed(actor, collection, slug, title);
      }
    } catch { /* non-fatal */ }

    // Either way, clean up any pending curation queue entries
    await removeQueueItemsBySlug(collection, slug).catch(() => {});

    // Dispatch revalidation
    const site = await getActiveSiteEntry().catch(() => null);
    if (site?.revalidateUrl) {
      const config = await getAdminConfig();
      const col = config.collections.find((c) => c.name === collection);
      const urlPrefix = (col as { urlPrefix?: string })?.urlPrefix;
      dispatchRevalidation(site, { collection, slug, action: "deleted" }, urlPrefix).catch(() => {});
    }

    // F35 — fire content webhook
    // Distinct events: "deleted" = hard-delete (no recovery), "trashed" = soft-trash.
    // Webhook consumers can subscribe to one without the other.
    fireContentEvent(permanent ? "deleted" : "trashed", collection, slug, doc, `user:${delSession.email}`).catch(() => {}); // i18n-ignore: webhook actor id

    await invalidateQuickCacheOnWrite(); // F158: content deleted/trashed → refresh overview/drafts
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error(err);
    return serverError(err, { route: "DELETE /api/cms/[collection]/[slug]" }, undefined, t);
  }
  });
  return result instanceof Response ? result : (result as Response);
}
