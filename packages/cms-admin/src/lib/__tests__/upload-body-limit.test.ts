import { describe, it, expect, vi } from "vitest";
import { MAX_REQUEST_BODY_BYTES, MAX_REQUEST_BODY_MB } from "../upload-limits";
import nextConfig from "../../../next.config";

/** Upmetrics 946c625b — the proxy cut bodies at Next's 10 MB default and uploads died as a 500. */
vi.mock("@/lib/require-role", () => ({ denyViewers: async () => null }));
vi.mock("@/lib/media", () => ({ getMediaAdapter: async () => { throw new Error("must not be reached"); } }));

const call = async (headers: Record<string, string>, body: string) => {
  const { NextRequest } = await import("next/server");
  const { POST } = await import("@/app/api/upload/route");
  return POST(new NextRequest("http://x/api/upload", { method: "POST", headers, body }));
};

describe("upload body limit", () => {
  it("tells the proxy to pass more than Next's 10 MB default", () => {
    expect(nextConfig.experimental?.proxyClientMaxBodySize).toBe(`${MAX_REQUEST_BODY_MB}mb`);
    expect(MAX_REQUEST_BODY_MB).toBeGreaterThan(10);
  });
  it("answers 413 above the limit", async () => {
    const res = await call({ "content-length": String(MAX_REQUEST_BODY_BYTES + 1) }, "x");
    expect(res.status).toBe(413);
  });
  it("answers 400, not 500, for a body that is not multipart", async () => {
    const res = await call({ "content-type": "multipart/form-data; boundary=zz" }, "--zz\r\ncut off");
    expect(res.status).toBe(400);
  });
});
