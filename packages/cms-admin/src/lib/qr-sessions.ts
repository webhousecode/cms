/**
 * F59 phase 2 — QR code login session store.
 *
 * Discord-style cross-device login: the desktop generates a short-lived
 * sessionId, encodes it in a QR code, and waits. Any already-authenticated
 * client (mobile app in phase 3, or simply another browser tab where the
 * user is logged in) opens the approval URL, confirms, and the desktop is
 * instantly signed in.
 *
 * Storage is an in-memory Map. That's fine for single-instance deploys
 * (Fly.io with one machine, local dev). For multi-instance deploys this
 * needs to move to Redis or a DB row — wire it through the same interface
 * and nothing else changes.
 *
 * Lifecycle:
 *   created → pending → approved → claimed   (success)
 *                    └→ expired             (5 min TTL)
 *                    └→ rejected            (user said no)
 *
 * "claimed" is set atomically when the desktop exchanges the session for a
 * cookie — preventing replay if someone intercepts the QR code AND the
 * approval signal.
 */

import { getT } from "@/i18n/locale";
type Translate = (key: string, vars?: Record<string, string | number>) => string;
import crypto from "crypto";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "fs";
import path from "path";
import os from "os";

export type QrSessionStatus = "pending" | "approved" | "claimed" | "rejected" | "expired";

export interface QrSession {
  id: string;
  createdAt: number;
  expiresAt: number;
  status: QrSessionStatus;
  approvedUserId?: string;
  /** Free-form description of the desktop browser shown to the approver. */
  userAgent?: string;
}

const TTL_MS = 15 * 60 * 1000;
/** A code shown on a login screen is scanned right away; mobile pairing keeps the longer default. */
export const LOGIN_QR_TTL_MS = 5 * 60 * 1000;

// Persist to disk in dev so Turbopack hot-reloads don't wipe sessions.
const SESSIONS_FILE = path.join(os.tmpdir(), "wh-cms-qr-sessions.json");

function loadSessions(): Map<string, QrSession> {
  try {
    if (existsSync(SESSIONS_FILE)) {
      const data = JSON.parse(readFileSync(SESSIONS_FILE, "utf-8")) as [string, QrSession][];
      return new Map(data);
    }
  } catch { /* corrupt file — start fresh */ }
  return new Map();
}

function saveSessions(m: Map<string, QrSession>): void {
  try {
    writeFileSync(SESSIONS_FILE, JSON.stringify([...m.entries()]), { encoding: "utf-8", mode: 0o600 });
  } catch { /* non-fatal */ }
}

const SESSIONS = loadSessions();

/** Sweep expired sessions (called on each create). */
function sweep() {
  const now = Date.now();
  for (const [id, s] of SESSIONS) {
    if (s.expiresAt < now && s.status === "pending") {
      s.status = "expired";
    }
    // Drop fully terminal sessions older than 10 min
    if (s.expiresAt + 5 * 60 * 1000 < now) {
      SESSIONS.delete(id);
    }
  }
}

export function createQrSession(userAgent?: string, ttlMs = TTL_MS): QrSession {
  sweep();
  const id = crypto.randomBytes(24).toString("base64url");
  const now = Date.now();
  const session: QrSession = {
    id,
    createdAt: now,
    expiresAt: now + ttlMs,
    status: "pending",
    userAgent,
  };
  SESSIONS.set(id, session);
  saveSessions(SESSIONS);
  return session;
}

export function getQrSession(id: string): QrSession | null {
  const s = SESSIONS.get(id);
  if (!s) return null;
  if (s.status === "pending" && s.expiresAt < Date.now()) {
    s.status = "expired";
  }
  return s;
}

export function approveQrSession(id: string, userId: string, t: Translate = getT("en")): QrSession {
  const s = SESSIONS.get(id);
  if (!s) throw new Error(t("system.auth.qrNotFound"));
  if (s.status !== "pending") throw new Error(t("system.auth.qrStatus", { status: s.status }));
  if (s.expiresAt < Date.now()) {
    s.status = "expired";
    throw new Error(t("system.auth.qrExpired"));
  }
  s.status = "approved";
  s.approvedUserId = userId;
  saveSessions(SESSIONS);
  return s;
}

export function rejectQrSession(id: string, t: Translate = getT("en")): QrSession {
  const s = SESSIONS.get(id);
  if (!s) throw new Error(t("system.auth.qrNotFound"));
  if (s.status !== "pending") throw new Error(t("system.auth.qrStatus", { status: s.status }));
  s.status = "rejected";
  return s;
}

/**
 * Atomically claim an approved session — returns the userId once and only
 * once. Subsequent calls return null. Prevents replay if the QR/sid leaks.
 */
export function claimQrSession(id: string): { userId: string } | null {
  const s = SESSIONS.get(id);
  if (!s) return null;
  if (s.status !== "approved" || !s.approvedUserId) return null;
  s.status = "claimed";
  const userId = s.approvedUserId;
  saveSessions(SESSIONS);
  setTimeout(() => { SESSIONS.delete(id); saveSessions(SESSIONS); }, 30_000);
  return { userId };
}

/** Test-only: clear store. */
export function _resetQrSessions() {
  SESSIONS.clear();
}

/** Debug: return all session ids + statuses. */
export function _debugQrSessions(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, s] of SESSIONS) out[id.slice(0, 8)] = s.status;
  return out;
}
