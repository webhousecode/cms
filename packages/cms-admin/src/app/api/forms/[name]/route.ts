import { NextRequest, NextResponse } from "next/server";
import { requiredFieldErrors, type RequiredCheckField } from "@/lib/document-schema";
import { siteOriginsWithSiblings } from "@/lib/cors-origin";
import { getActiveSitePaths } from "@/lib/site-paths";
import { getAllForms } from "@/lib/forms/store";
import { readSiteConfig } from "@/lib/site-config";
import { FormService } from "@/lib/forms/service";
import { isHoneypotTriggered, hashIp, isRateLimited, HONEYPOT_FIELD, validateTurnstile, TURNSTILE_TEST_SECRET_KEY, EMAIL_PATTERN, PHONE_PATTERN } from "@/lib/forms/spam";
import { notifyFormSubmission } from "@/lib/forms/notify";
import { originAllowed } from "@/lib/cors-origin";
import { getServerTSafe } from "@/i18n/server";

function corsHeaders(origin: string | null, allowed: string[]): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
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
    // Every host the site answers on. Reading previewSiteUrl alone meant a site
    // that moved to its real domain rejected every form submission from it —
    // silently, with the visitor seeing a failed send. Found alongside the
    // inline-edit gate on sanneandersen.dk's launch day; nobody had reported
    // this half, because a form that stops working reports nothing.
    const siteConfig = await readSiteConfig();
    origins.push(...siteOriginsWithSiblings(siteConfig));
  } catch { /* no site config */ }
  // In dev, allow localhost on common ports
  if (process.env.NODE_ENV !== "production") {
    origins.push("http://localhost:3000", "http://localhost:3009", "http://localhost:3011", "https://localhost:3010");
  }
  return origins;
}

/** OPTIONS — CORS preflight. */
export async function OPTIONS(req: NextRequest) {
  const origin = req.headers.get("origin");
  const allowed = await getAllowedOrigins();
  return new NextResponse(null, { status: 204, headers: corsHeaders(origin, allowed) });
}

/**
 * POST /api/forms/[name] — public form submission endpoint.
 *
 * Accepts both application/json and application/x-www-form-urlencoded
 * (native HTML form submit). Rate-limited, honeypot-checked, schema-validated.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const t = await getServerTSafe();
  const { name } = await params;
  const origin = req.headers.get("origin");
  const allowed = await getAllowedOrigins();
  const cors = corsHeaders(origin, allowed);

  // Look up form definition (config + admin-defined)
  const allForms = await getAllForms();
  const form = allForms.find((f) => f.name === name);
  if (!form) {
    return NextResponse.json({ error: t("errApi.common.formNotFound") }, { status: 404, headers: cors });
  }

  // Parse body — support both JSON and form-urlencoded
  let body: Record<string, unknown>;
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  } else {
    const fd = await req.formData().catch(() => null);
    if (!fd) return NextResponse.json({ error: t("errApi.common.invalidBody") }, { status: 400, headers: cors });
    body = Object.fromEntries(fd.entries());
  }

  // Spam: honeypot
  if (form.spam?.honeypot !== false && isHoneypotTriggered(body)) {
    // Return 200 to not tip off bots, but don't store
    return NextResponse.json({ ok: true, message: form.successMessage ?? t("errApi.common.thankYou") }, { headers: cors });
  }

  // Spam: rate limit
  // Security W53 M7 — x-forwarded-for is the sender's to write; Fly sets fly-client-ip itself.
  const ip = req.headers.get("fly-client-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";
  const ipHash = hashIp(ip);
  const maxPerHour = form.spam?.rateLimit ?? 5;
  if (isRateLimited(ipHash, name, maxPerHour)) {
    return NextResponse.json({ error: t("errApi.forms.tooMany") }, { status: 429, headers: cors });
  }

  // One address cannot be mailed without end, whoever is sending (auto-reply goes there).
  const recipient = typeof body.email === "string" ? body.email.toLowerCase().trim() : "";
  if (recipient && isRateLimited(hashIp(recipient), `${name}:to`, maxPerHour)) {
    return NextResponse.json({ error: t("errApi.forms.tooMany") }, { status: 429, headers: cors });
  }

  // Spam: Cloudflare Turnstile — opt-in only (spam.turnstile === true). Unlike
  // honeypot/rateLimit this is NOT on-by-default: it requires the calling
  // client to render a widget and submit a token, so defaulting it to enabled
  // would block every submission from a form whose client hasn't adopted it.
  if (form.spam?.turnstile === true) {
    const token = String(body.turnstileToken ?? "");
    // The test key approves everything, so it is for development only: production fails closed.
    const secret = process.env.TURNSTILE_SECRET_KEY || (process.env.NODE_ENV === "production" ? "" : TURNSTILE_TEST_SECRET_KEY);
    const ok = secret !== "" && token.length > 0 && (await validateTurnstile(token, secret, ip !== "unknown" ? ip : undefined));
    if (!ok) {
      return NextResponse.json({ error: t("errApi.forms.verificationFailed") }, { status: 400, headers: cors });
    }
  }

  // Schema validation — check required fields
  const errors: string[] = [];
  for (const field of form.fields) {
    if (field.type === "hidden") continue; // hidden fields are optional
    const val = body[field.name];
    // Required-ness is decided by the shared rule (F174), not re-implemented
    // here. This route is where the check was ORIGINALLY written, and it never
    // reached the content write path — a second copy is exactly the bug.
    errors.push(...requiredFieldErrors([field as RequiredCheckField], body, t));
    if (val !== undefined && val !== "") {
      // Built-in format check by field type — runs even without a custom
      // validation.pattern, so "email"/"phone" fields are never accepted
      // unvalidated just because no one configured a regex.
      if (field.type === "email" && !EMAIL_PATTERN.test(String(val))) {
        errors.push(t("errApi.forms.invalidEmail", { field: field.label || field.name }));
      }
      if (field.type === "phone" && !PHONE_PATTERN.test(String(val))) {
        errors.push(t("errApi.forms.invalidPhone", { field: field.label || field.name }));
      }
      if (field.validation?.pattern && !new RegExp(field.validation.pattern).test(String(val))) {
        errors.push(t("errApi.forms.invalidField", { field: field.label || field.name }));
      }
    }
  }
  if (errors.length > 0) {
    return NextResponse.json({ error: errors.join(", ") }, { status: 400, headers: cors });
  }

  // Strip honeypot field + internal fields from stored data
  const cleanData: Record<string, unknown> = {};
  for (const field of form.fields) {
    if (body[field.name] !== undefined) cleanData[field.name] = body[field.name];
  }

  // Store
  const { dataDir } = await getActiveSitePaths();
  const svc = new FormService(dataDir);
  const submission = await svc.create(name, cleanData, { ipHash, userAgent: req.headers.get("user-agent") ?? undefined });

  // Notify (fire-and-forget)
  notifyFormSubmission(form, submission).catch(() => {});

  // Response — if successRedirect is set and request was form-urlencoded, redirect
  if (form.successRedirect && ct.includes("form-urlencoded")) {
    return NextResponse.redirect(form.successRedirect, { status: 303, headers: cors });
  }

  return NextResponse.json(
    { ok: true, message: form.successMessage ?? t("errApi.common.thankYou"), id: submission.id },
    { headers: cors },
  );
}
