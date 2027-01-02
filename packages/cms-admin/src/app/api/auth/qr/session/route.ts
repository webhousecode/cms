import { findLanHost } from "@/lib/lan-host";
import { NextRequest, NextResponse } from "next/server";
import os from "os";
import QRCode from "qrcode";
import { createQrSession, LOGIN_QR_TTL_MS } from "@/lib/qr-sessions";
import { getServerTSafe } from "@/i18n/server";

/**
 * For dev: when the request hits http://localhost the QR would encode an
 * unscannable URL (no phone can resolve "localhost"). Substitute the first
 * non-internal IPv4 address so the QR points at the LAN interface, which
 * Next.js dev server already listens on.
 */

/** POST /api/auth/qr/session — create a pending QR login session. */
export async function POST(req: NextRequest) {
  const t = await getServerTSafe();
  if (process.env.NEXT_PUBLIC_CMS_ENABLE_QR_LOGIN !== "true") {
    return NextResponse.json({ error: t("errApi.authQr.disabled") }, { status: 404 });
  }
  const ua = req.headers.get("user-agent") ?? undefined;
  const session = createQrSession(ua, LOGIN_QR_TTL_MS);

  // Build the URL the mobile app / approver will open
  const fwdHost = req.headers.get("x-forwarded-host");
  const fwdProto = req.headers.get("x-forwarded-proto");
  const url = new URL(req.url);
  let host = fwdHost ?? url.host;
  const proto = fwdProto ?? url.protocol.replace(":", "");

  // Dev convenience: rewrite localhost → LAN IP so phones can scan the QR.
  if (/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:|$)/.test(host)) {
    const lan = findLanHost();
    if (lan) {
      const port = host.includes(":") ? host.split(":")[1] : "";
      host = port ? `${lan}:${port}` : lan;
    }
  }

  const approveUrl = `${proto}://${host}/admin/approve/${session.id}`; // i18n-ignore: approval URL

  const qrDataUrl = await QRCode.toDataURL(approveUrl, {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 220,
    color: { dark: "#0D0D0D", light: "#FFFFFF" },
  });

  return NextResponse.json({
    sessionId: session.id,
    expiresAt: session.expiresAt,
    approveUrl,
    qrDataUrl,
  });
}
