/**
 * Security W48 H1 — an id taken from a URL or request body must never reach a
 * file path unchecked. These tests pin the shared guard AND every store that
 * builds `<dir>/<id>.json` from a caller-supplied id.
 *
 * The store tests run against a real temp dir with a "victim" file one level
 * above the store directory: a traversal that works would read/overwrite/delete
 * it. Each case asserts the victim is untouched.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";

let DATA_DIR = "";

vi.mock("../site-paths", () => ({
  getActiveSitePaths: async () => ({ dataDir: DATA_DIR, contentDir: DATA_DIR, uploadDir: DATA_DIR }),
}));
vi.mock("@/lib/site-paths", () => ({
  getActiveSitePaths: async () => ({ dataDir: DATA_DIR, contentDir: DATA_DIR, uploadDir: DATA_DIR }),
}));
vi.mock("../site-registry", () => ({ getAdminDataDir: () => DATA_DIR }));

import { isSafeFileId, jsonPathIn, InvalidIdError } from "../safe-file-id";
import { getAgent, updateAgent, deleteAgent } from "../agents";
import { getWorkflow, updateWorkflow, deleteWorkflow } from "../agent-workflows";
import { getLocalTemplate, deleteLocalTemplate } from "../agent-templates";
import { getConversation, saveConversation, deleteConversation } from "../chat/conversation-store";
import { FormService } from "../forms/service";
import { readFeedback, appendFeedback } from "../agent-feedback";
import { readBuildRecord, recordBuildEvent } from "../build-orchestrator/build-log";

const HOSTILE = [
  "../victim",
  "..%2Fvictim",
  "../../victim",
  "../../../victim",
  "../../../../victim",
  "..\\victim",
  "/etc/passwd",
  "a/b",
  "a\\b",
  ".",
  "..",
  "",
  "victim\0",
  "x".repeat(200),
];

const SECRET = JSON.stringify({ id: "victim", secret: "do-not-read" });

beforeEach(async () => {
  DATA_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "safe-file-id-"));
  // The store dirs sit one level below DATA_DIR; the victim sits at DATA_DIR/victim.json
  // so `<store>/../victim.json` resolves to it.
  await fs.writeFile(path.join(DATA_DIR, "victim.json"), SECRET);
  for (const d of ["agents", "agent-workflows", "chat-conversations/u1", "submissions/contact"]) {
    await fs.mkdir(path.join(DATA_DIR, d), { recursive: true });
  }
});

async function victimIntact() {
  expect(await fs.readFile(path.join(DATA_DIR, "victim.json"), "utf-8")).toBe(SECRET);
}

describe("isSafeFileId", () => {
  it("accepts every id shape the CMS itself generates", () => {
    for (const id of [
      "content-writer",
      "agent-1764331200000-a1b2c3",
      "wf-1764331200000-a1b2c3",
      "tpl-1a2b3c4d",
      "6f1c1f0e-2f5a-4b7e-9d0a-3c4d5e6f7a8b",
      "contact",
      "contactForm",
      "contact_form",
    ]) {
      expect(isSafeFileId(id), id).toBe(true);
    }
  });

  it("rejects separators, dots, empties, control chars and over-long ids", () => {
    for (const id of HOSTILE) expect(isSafeFileId(id), JSON.stringify(id)).toBe(false);
  });

  it("rejects non-strings", () => {
    for (const v of [undefined, null, 1, {}, [], ["a"]]) expect(isSafeFileId(v)).toBe(false);
  });

  it("jsonPathIn throws InvalidIdError for a hostile id and never resolves outside the dir", () => {
    for (const id of HOSTILE) expect(() => jsonPathIn("/data/agents", id)).toThrow(InvalidIdError);
    expect(jsonPathIn("/data/agents", "agent-1")).toBe(path.join("/data/agents", "agent-1.json"));
  });
});

describe("stores refuse a traversing id (Security W48 H1)", () => {
  it("agents: get → null, update/delete throw, victim untouched", async () => {
    for (const id of HOSTILE) {
      expect(await getAgent(id), id).toBeNull();
      await expect(updateAgent(id, { name: "pwned" })).rejects.toThrow();
      await expect(deleteAgent(id)).rejects.toThrow();
    }
    await victimIntact();
  });

  it("workflows: get → null, update/delete throw, victim untouched", async () => {
    for (const id of HOSTILE) {
      expect(await getWorkflow(id), id).toBeNull();
      await expect(updateWorkflow(id, { name: "pwned" })).rejects.toThrow();
      await expect(deleteWorkflow(id)).rejects.toThrow();
    }
    await victimIntact();
  });

  it("agent templates: get → null, delete throws, victim untouched", async () => {
    for (const id of HOSTILE) {
      expect(await getLocalTemplate("org1", id), id).toBeNull();
      await expect(deleteLocalTemplate("org1", id)).rejects.toThrow();
    }
    await victimIntact();
  });

  it("chat conversations: get → null, save/delete refuse, nothing written outside the user dir", async () => {
    for (const id of HOSTILE) {
      expect(await getConversation("u1", id), id).toBeNull();
      await expect(
        saveConversation({
          id,
          userId: "u1",
          title: "pwned",
          messages: [],
          createdAt: "2026-11-28T00:00:00.000Z",
          updatedAt: "2026-11-28T00:00:00.000Z",
        }),
      ).rejects.toThrow();
      expect(await deleteConversation("u1", id), id).toBe(false);
    }
    await victimIntact();
    expect(await fs.readdir(path.join(DATA_DIR, "chat-conversations"))).toEqual(["u1"]);
  });

  it("forms: a hostile form name or submission id reads nothing and changes nothing", async () => {
    const svc = new FormService(DATA_DIR);
    for (const id of HOSTILE) {
      expect(await svc.get("contact", id), id).toBeNull();
      await expect(svc.updateStatus("contact", id, "read")).rejects.toThrow();
      await expect(svc.delete("contact", id)).rejects.toThrow();
    }
    for (const name of HOSTILE) {
      expect(await svc.list(name), name).toEqual([]);
      expect(await svc.get(name, "x"), name).toBeNull();
      await expect(svc.create(name, {}, {})).rejects.toThrow();
    }
    await victimIntact();
  });

  // Security W44 NY-K-A names agent-feedback.ts too: `agents/<agentId>/feedback.json`
  // with an agentId from the URL, plus mkdir + write — so a hostile id could read
  // or overwrite a feedback.json in any directory and create the directory tree.
  it("agent feedback: a hostile agent id reads nothing, writes nothing, creates no directory", async () => {
    const victimDir = path.join(DATA_DIR, "victimdir");
    await fs.mkdir(victimDir, { recursive: true });
    const victimFile = path.join(victimDir, "feedback.json");
    const victimBody = JSON.stringify([{ id: "v", type: "rejection", notes: "secret", createdAt: "2026-01-01T00:00:00.000Z" }]);
    await fs.writeFile(victimFile, victimBody);
    const before = (await fs.readdir(DATA_DIR)).sort();

    for (const id of ["../victimdir", "../../" + path.basename(DATA_DIR) + "/victimdir", "..", ".", "a/b", "", "x".repeat(200)]) {
      expect(await readFeedback(id), id).toEqual([]);
      await expect(appendFeedback(id, { type: "rejection", notes: "pwned" })).rejects.toThrow();
    }
    expect(await fs.readFile(victimFile, "utf-8")).toBe(victimBody);
    expect((await fs.readdir(DATA_DIR)).sort()).toEqual(before);
  });

  // The W44 report asks for a grep of the rest of lib/ for `${id}.json`. That
  // found build-log.ts: `sha` comes straight from ?sha= on /api/builder/status
  // and the route returns the parsed file.
  it("build log: a hostile sha or site id reads nothing, writes nothing, creates no directory", async () => {
    const before = (await fs.readdir(DATA_DIR)).sort();
    for (const id of HOSTILE) {
      expect(await readBuildRecord("site1", id), `sha ${id}`).toBeNull();
      await expect(recordBuildEvent({ siteId: "site1", sha: id, phase: "init" })).rejects.toThrow();
      expect(await readBuildRecord(id, "abc123"), `site ${id}`).toBeNull();
      await expect(recordBuildEvent({ siteId: id, sha: "abc123", phase: "init" })).rejects.toThrow();
    }
    await victimIntact();
    expect((await fs.readdir(DATA_DIR)).sort()).toEqual(before);
  });

  it("build log CONTROL: a real sha still records and reads back", async () => {
    await recordBuildEvent({ siteId: "site1", sha: "0a1b2c3d4e5f", phase: "init" });
    expect((await readBuildRecord("site1", "0a1b2c3d4e5f"))?.sha).toBe("0a1b2c3d4e5f");
  });

  it("agent feedback CONTROL: a legitimate agent id still appends and reads back", async () => {
    const e = await appendFeedback("agent-1764331200000-a1b2c3", { type: "rejection", notes: "too long" });
    const back = await readFeedback("agent-1764331200000-a1b2c3");
    expect(back.map((x) => x.id)).toEqual([e.id]);
  });

  it("CONTROL: a legitimate id still round-trips in every store", async () => {
    const svc = new FormService(DATA_DIR);
    const sub = await svc.create("contact", { a: 1 }, {});
    expect((await svc.get("contact", sub.id))?.id).toBe(sub.id);

    await saveConversation({
      id: "6f1c1f0e-2f5a-4b7e-9d0a-3c4d5e6f7a8b",
      userId: "u1",
      title: "ok",
      messages: [],
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    });
    expect((await getConversation("u1", "6f1c1f0e-2f5a-4b7e-9d0a-3c4d5e6f7a8b"))?.title).toBe("ok");

    await fs.writeFile(
      path.join(DATA_DIR, "agents", "my-agent.json"),
      JSON.stringify({ id: "my-agent", name: "A", updatedAt: "2026-11-28T00:00:00.000Z" }),
    );
    expect((await getAgent("my-agent"))?.id).toBe("my-agent");
  });
});
