import { cookies } from "next/headers";
import { getSessionUser } from "@/lib/auth";
import { onSchedulerEvent } from "@/lib/scheduler-bus";
import { getServerTSafe } from "@/i18n/server";
import { getSiteRole } from "@/lib/require-role";
import { getActiveSiteIds } from "@/lib/site-paths";

export const dynamic = "force-dynamic";

export async function GET() {
  const t = await getServerTSafe();
  const session = await getSessionUser(await cookies());
  if (!session || !(await getSiteRole())) {
    return new Response(t("errAdmin.common.unauthorized"), { status: 401 });
  }

  // Resolved now, while the request (and its cookies) is live. Null = single-site mode.
  const site = await getActiveSiteIds();
  const encoder = new TextEncoder();
  let keepalive: ReturnType<typeof setInterval>;
  let unsub: (() => void) | undefined;

  const stream = new ReadableStream({
    start(controller) {
      keepalive = setInterval(() => {
        try { controller.enqueue(encoder.encode(": keepalive\n\n")); /* i18n-ignore: SSE comment line */ } catch { /* closed */ }
      }, 30_000);

      unsub = onSchedulerEvent((evt) => {
        if (site && (evt.orgId !== site.orgId || evt.siteId !== site.siteId)) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
        } catch { /* client disconnected */ }
      });
    },
    cancel() {
      clearInterval(keepalive);
      unsub?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
