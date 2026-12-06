import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { revisionsFileFor, internalApiPath } from "../mcp-admin-paths";
import { InvalidIdError } from "../safe-file-id";

// F214.1 — MCP arguments must never steer a file path or an internal URL.

const BAD = ["../x", "..", "a/b", "a\\b", "/etc/passwd", "a\0b", "", ".hidden", "a.b", "%2e%2e%2f", "..%2f..%2fsecret"];

describe("revisionsFileFor", () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "f214-"));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("builds <projectDir>/_revisions/<collection>/<slug>.json for valid ids", () => {
    expect(revisionsFileFor(root, "posts", "hello-world")).toBe(
      path.join(root, "_revisions", "posts", "hello-world.json"),
    );
  });

  it.each(BAD)("rejects collection %j", (bad) => {
    expect(() => revisionsFileFor(root, bad, "ok")).toThrow(InvalidIdError);
  });

  it.each(BAD)("rejects slug %j", (bad) => {
    expect(() => revisionsFileFor(root, "posts", bad)).toThrow(InvalidIdError);
  });

  it("rejects non-string input", () => {
    expect(() => revisionsFileFor(root, undefined as never, "ok")).toThrow(InvalidIdError);
    expect(() => revisionsFileFor(root, "posts", 42 as never)).toThrow(InvalidIdError);
  });

  it("the traversal that used to leak a sibling .json file is refused", async () => {
    await fs.writeFile(path.join(root, "secret.json"), '{"leak":true}');
    // old behaviour: path.join(root, "_revisions", "..", "x") + ".json" -> escapes the folder
    expect(() => revisionsFileFor(root, "..", "secret")).toThrow(InvalidIdError);
  });
});

describe("internalApiPath", () => {
  it("joins valid segments", () => {
    expect(internalApiPath("cms", "posts", "hello", "translate")).toBe("/api/cms/posts/hello/translate");
  });
  it.each(BAD)("rejects segment %j", (bad) => {
    expect(() => internalApiPath("cms", bad, "ok", "translate")).toThrow(InvalidIdError);
    expect(() => internalApiPath("cms", "ok", bad, "translate")).toThrow(InvalidIdError);
  });
});

// Security W49 H1 — the MCP route called its own HTTP API with the service token but named no
// site, so the proxy fell back to the registry's DEFAULT site: a key bound to site A could deploy,
// translate (write content) and run agents on the default site.
import { internalCallHeaders } from "../mcp-admin-paths";
import fsSync from "fs";

describe("internalCallHeaders", () => {
  it("names the key's org and site so the proxy scopes the call to THAT site", () => {
    const h = internalCallHeaders("tok", { orgId: "webhouse", siteId: "sanneandersen" });
    expect(h["x-cms-service-token"]).toBe("tok");
    expect(h["x-cms-active-org"]).toBe("webhouse");
    expect(h["x-cms-active-site"]).toBe("sanneandersen");
    expect(h["Content-Type"]).toBe("application/json");
  });

  it("for the single-site install (default/default) it names no site: the default IS the site", () => {
    const h = internalCallHeaders("tok", { orgId: "default", siteId: "default" });
    expect(h["x-cms-active-site"]).toBeUndefined();
    expect(h["x-cms-active-org"]).toBeUndefined();
    expect(h["x-cms-service-token"]).toBe("tok");
  });

  it.each([["../x"], ["a b"], ["A"], [""], ["a;b"]])("refuses an unsafe id %j (it ends up in a cookie)", (bad) => {
    expect(() => internalCallHeaders("tok", { orgId: bad, siteId: "ok" })).toThrow(InvalidIdError);
    expect(() => internalCallHeaders("tok", { orgId: "ok", siteId: bad })).toThrow(InvalidIdError);
  });
});

describe("every internal fetch in the MCP admin route is scoped to the key's site", () => {
  const src = fsSync.readFileSync(path.resolve(__dirname, "../../app/api/mcp/admin/route.ts"), "utf-8");
  const calls = [...src.matchAll(/await fetch\(/g)].map((m) => m.index as number);

  it("finds the internal calls (not an empty pass)", () => {
    expect(calls.length).toBeGreaterThanOrEqual(5);
  });
  it("each one builds its headers with internalCallHeaders — a sixth fetch without a site cannot slip in", () => {
    const unscoped = calls.filter((i) => !src.slice(i, i + 500).includes("internalCallHeaders("));
    expect(unscoped.map((i) => src.slice(0, i).split("\n").length)).toEqual([]);
  });
});
