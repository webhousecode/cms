/**
 * F30 — Form submission service.
 *
 * Stores submissions as individual JSON files under
 * `<dataDir>/submissions/<formName>/<id>.json`. One file per submission,
 * newest first when listed.
 */

import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import type { FormSubmission } from "./types";
import { isSafeFileId, jsonPathIn, InvalidIdError } from "../safe-file-id";

/** Loaded on the error path only — the i18n server module pulls in the auth chain. */
async function notFoundMessage(): Promise<string> {
  const { getServerTSafe } = await import("@/i18n/server");
  return (await getServerTSafe())("libText.formsService.submissionNotFound");
}

export class FormService {
  constructor(private dataDir: string) {}

  private dir(formName: string): string {
    // Security W48 H1 — the form name is a directory name; never a dot or slash.
    if (!isSafeFileId(formName)) throw new InvalidIdError();
    return path.join(this.dataDir, "submissions", formName);
  }

  async list(formName: string, opts?: { status?: FormSubmission["status"] }): Promise<FormSubmission[]> {
    if (!isSafeFileId(formName)) return [];
    const dir = this.dir(formName);
    let files: string[];
    try {
      files = await fs.readdir(dir);
    } catch {
      return [];
    }
    const subs: FormSubmission[] = [];
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const raw = await fs.readFile(path.join(dir, f), "utf-8");
        const sub = JSON.parse(raw) as FormSubmission;
        if (opts?.status && sub.status !== opts.status) continue;
        subs.push(sub);
      } catch {
        // skip corrupted files
      }
    }
    // newest first
    subs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return subs;
  }

  async get(formName: string, id: string): Promise<FormSubmission | null> {
    try {
      const raw = await fs.readFile(jsonPathIn(this.dir(formName), id), "utf-8");
      return JSON.parse(raw) as FormSubmission;
    } catch {
      return null;
    }
  }

  async create(
    formName: string,
    data: Record<string, unknown>,
    meta: { ipHash?: string; userAgent?: string },
  ): Promise<FormSubmission> {
    const dir = this.dir(formName);
    await fs.mkdir(dir, { recursive: true });

    const sub: FormSubmission = {
      id: crypto.randomUUID(),
      form: formName,
      data,
      status: "new",
      ipHash: meta.ipHash,
      userAgent: meta.userAgent,
      createdAt: new Date().toISOString(),
    };

    await fs.writeFile(path.join(dir, `${sub.id}.json`), JSON.stringify(sub, null, 2));
    return sub;
  }

  async updateStatus(formName: string, id: string, status: FormSubmission["status"]): Promise<FormSubmission> {
    const sub = await this.get(formName, id);
    if (!sub) throw new Error(await notFoundMessage());
    sub.status = status;
    if (status === "read" && !sub.readAt) sub.readAt = new Date().toISOString();
    await fs.writeFile(jsonPathIn(this.dir(formName), id), JSON.stringify(sub, null, 2));
    return sub;
  }

  async delete(formName: string, id: string): Promise<void> {
    try {
      await fs.unlink(jsonPathIn(this.dir(formName), id));
    } catch {
      throw new Error(await notFoundMessage());
    }
  }

  /**
   * Count unread (status=new) submissions across ALL forms.
   * Returns { formName: count }.
   */
  async unreadCounts(): Promise<Record<string, number>> {
    const subsDir = path.join(this.dataDir, "submissions");
    let formDirs: string[];
    try {
      formDirs = await fs.readdir(subsDir);
    } catch {
      return {};
    }

    const counts: Record<string, number> = {};
    for (const name of formDirs) {
      const stat = await fs.stat(path.join(subsDir, name)).catch(() => null);
      if (!stat?.isDirectory()) continue;
      const subs = await this.list(name, { status: "new" });
      if (subs.length > 0) counts[name] = subs.length;
    }
    return counts;
  }

  /** Export all submissions for a form as CSV. */
  async exportCsv(formName: string): Promise<string> {
    const subs = await this.list(formName);
    if (subs.length === 0) return "";

    // Gather all unique data keys across all submissions
    const keys = new Set<string>();
    for (const s of subs) {
      for (const k of Object.keys(s.data)) keys.add(k);
    }
    const dataKeys = Array.from(keys).sort();
    const headers = ["id", "status", "createdAt", "readAt", ...dataKeys];

    const escape = (v: unknown) => {
      const raw = v == null ? "" : String(v);
      // Security W53 L9 — a visitor's text must not run as a formula when the export is opened.
      const s = /^[=+\-@\t\r]/.test(raw) && typeof v === "string" ? `'${raw}` : raw;
      return s.includes(",") || s.includes('"') || s.includes("\n")
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };

    const rows = [headers.join(",")];
    for (const sub of subs) {
      const row = [sub.id, sub.status, sub.createdAt, sub.readAt ?? "", ...dataKeys.map((k) => escape(sub.data[k]))];
      rows.push(row.join(","));
    }
    return rows.join("\n");
  }
}
