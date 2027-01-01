import { NextRequest, NextResponse } from "next/server";
import { readAiConfig, writeAiConfig, maskAiConfig, type AiConfig } from "@/lib/ai-config";
import { requirePermission } from "@/lib/permissions";
import { getServerTSafe } from "@/i18n/server";

export async function GET() {
  const t = await getServerTSafe();
  try {
    const config = await readAiConfig();
    const masked = maskAiConfig(config);
    // Security W53 H3 — even a masked key is not for every member.
    if (await requirePermission("settings.edit")) {
      for (const key of Object.keys(masked)) if (/apiKey$/i.test(key)) delete (masked as unknown as Record<string, unknown>)[key];
    }
    return NextResponse.json(masked);
  } catch (err) {
    const msg = err instanceof Error ? err.message : t("errAdmin.common.error");
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const t = await getServerTSafe();
  const denied = await requirePermission("settings.edit"); if (denied) return denied;
  try {
    const body = (await request.json()) as Partial<AiConfig>;
    const existing = await readAiConfig();

    function mergeKey(newVal: string | undefined, existingVal: string | undefined): string | undefined {
      if (typeof newVal === "string" && newVal.trim()) return newVal.trim();
      if (newVal === "") return undefined;
      return existingVal;
    }

    const updated: AiConfig = {
      defaultProvider: body.defaultProvider ?? existing.defaultProvider,
      // F190 — mistralApiKey MANGLEDE her, mens typen, masken, getKeyFor() og
      // getAI() alle kender feltet. Enhver gemning skrev derfor et objekt uden
      // den, og nøglen til STANDARDUDBYDEREN (defaultProvider = "mistral")
      // forsvandt tavst. 200 tilbage, felt væk — det ligner et felt der aldrig
      // blev udfyldt. Vagten mod det næste tab står i ai-config-fields.test.ts.
      mistralApiKey: mergeKey(body.mistralApiKey, existing.mistralApiKey),
      elevenlabsApiKey: mergeKey(body.elevenlabsApiKey, existing.elevenlabsApiKey),
      anthropicApiKey: mergeKey(body.anthropicApiKey, existing.anthropicApiKey),
      openaiApiKey: mergeKey(body.openaiApiKey, existing.openaiApiKey),
      geminiApiKey: mergeKey(body.geminiApiKey, existing.geminiApiKey),
      webSearchProvider: body.webSearchProvider ?? existing.webSearchProvider,
      braveApiKey: mergeKey(body.braveApiKey, existing.braveApiKey),
      tavilyApiKey: mergeKey(body.tavilyApiKey, existing.tavilyApiKey),
    };

    await writeAiConfig(updated);
    return NextResponse.json(maskAiConfig(updated));
  } catch (err) {
    const msg = err instanceof Error ? err.message : t("errAdmin.common.error");
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
