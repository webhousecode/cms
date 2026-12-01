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
