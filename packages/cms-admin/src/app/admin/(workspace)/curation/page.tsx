"use client";

import { renderMarkdown } from "@/lib/curation-markdown";
import { useState, useEffect, useCallback } from "react";
import { Inbox, Check, X, Pencil, Volume2, StopCircle, SlidersHorizontal, Eye } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox-styled";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { TabTitle } from "@/lib/tabs-context";
import { useSiteRole } from "@/hooks/use-site-role";
import { useT } from "@/lib/i18n-context";

interface AlternativeOutput {
  model: string;
  contentData: Record<string, unknown>;
  costUsd?: number;
  score?: number;
}

interface QueueItem {
  id: string;
  agentId: string;
  agentName: string;
  collection: string;
  slug: string;
  title: string;
  status: "ready" | "in_review" | "approved" | "rejected" | "published";
  generatedAt: string;
  contentData: Record<string, unknown>;
  alternatives?: AlternativeOutput[];
  seoScore?: number;
  costUsd: number;
  rejectionFeedback?: string;
}

/** Strip vendor/date suffixes so model badges fit on a chip. */
function shortModelName(model: string): string {
  return model
    .replace(/^claude-/, "")
    .replace(/-\d{8}$/, "")
    .replace(/-latest$/, "");
}

type TabId = "ready" | "in_review" | "approved" | "rejected";

const TABS: { id: TabId; label: string }[] = [
  { id: "ready", label: "tools.curation.tabReady" },
  { id: "in_review", label: "tools.curation.tabInReview" },
  { id: "approved", label: "tools.curation.tabApproved" },
  { id: "rejected", label: "tools.curation.tabRejected" },
];

function relativeTime(iso: string, t: (key: string, vars?: Record<string, string | number>) => string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t("tools.curation.justNow");
  if (mins < 60) return t("tools.curation.minsAgo", { n: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t("tools.curation.hoursAgo", { n: hours });
  const days = Math.floor(hours / 24);
  return t("tools.curation.daysAgo", { n: days });
}

const VALID_TABS: TabId[] = ["ready", "in_review", "approved", "rejected"];
const STORAGE_KEY = "cms:curation-tab";

function getSavedTab(): TabId {
  try {
    const v = localStorage.getItem(STORAGE_KEY) as TabId | null;
    return v && VALID_TABS.includes(v) ? v : "ready";
  } catch { return "ready"; }
}

export default function CurationPage() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const siteRole = useSiteRole();
  const readOnly = siteRole === null || siteRole === "viewer";
  const [tab, setTab] = useState<TabId>(() => {
    // URL param wins (e.g. coming back from editor), otherwise localStorage
    const urlTab = searchParams.get("tab") as TabId | null;
    if (urlTab && VALID_TABS.includes(urlTab)) return urlTab;
    return getSavedTab();
  });

  // Load curation tab from server on mount
  useEffect(() => {
    fetch("/api/admin/user-state").then((r) => r.ok ? r.json() : null).then((state) => {
      if (state?.curationTab && VALID_TABS.includes(state.curationTab) && !searchParams.get("tab")) {
        setTab(state.curationTab as TabId);
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function switchTab(next: TabId) {
    setTab(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch {}
    fetch("/api/admin/user-state", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ curationTab: next }) }).catch(() => {});
    router.replace(`/admin/curation?tab=${next}`, { scroll: false });
  }
  const [items, setItems] = useState<QueueItem[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectFeedback, setRejectFeedback] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<Record<string, unknown>>({});
  const [previewItem, setPreviewItem] = useState<QueueItem | null>(null);

  // ESC closes the preview modal
  useEffect(() => {
    if (!previewItem) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setPreviewItem(null); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [previewItem]);
  const [schemas, setSchemas] = useState<Record<string, { name: string; type: string; options?: { label: string; value: string }[] }[]>>({});

  const loadItems = useCallback(async () => {
    const res = await fetch(`/api/cms/curation?status=${tab}`);
    if (res.ok) setItems(await res.json());
    setLoading(false);
  }, [tab]);

  const loadCounts = useCallback(async () => {
    const res = await fetch("/api/cms/curation?stats=true");
    if (res.ok) setCounts(await res.json());
  }, []);

  useEffect(() => {
    setLoading(true);
    loadItems();
  }, [loadItems]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  async function handleApprove(id: string) {
    await fetch(`/api/cms/curation/${id}/approve`, { method: "POST" });
    loadItems();
    loadCounts();
  }

  async function handleEditFirst(item: QueueItem) {
    // Create the document as a draft so the editor can open it
    const res = await fetch(`/api/cms/curation/${item.id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asDraft: true }),
    });
    if (res.ok) {
      router.push(`/admin/content/${item.collection}/${item.slug}?from=curation`);
    }
  }

  async function handleReject(id: string) {
    if (!rejectFeedback.trim()) return;
    await fetch(`/api/cms/curation/${id}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ feedback: rejectFeedback }),
    });
    setRejectingId(null);
    setRejectFeedback("");
    loadItems();
    loadCounts();
  }

  const [speakingId, setSpeakingId] = useState<string | null>(null);

  function handleSpeak(item: QueueItem) {
    if (speakingId) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      if (speakingId === item.id) return; // toggle off
    }
    const text = `${item.title}. ${
      typeof item.contentData.content === "string"
        ? item.contentData.content.slice(0, 300)
        : ""
    }`;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    window.speechSynthesis.speak(utterance);
    setSpeakingId(item.id);
  }

  function handleStop() {
    window.speechSynthesis.cancel();
    setSpeakingId(null);
  }

  async function loadSchema(collection: string) {
    if (schemas[collection]) return;
    const res = await fetch(`/api/cms/collections/${collection}/schema`);
    if (res.ok) {
      const data = await res.json();
      setSchemas((prev) => ({ ...prev, [collection]: data.fields }));
    }
  }

  async function handleEditFields(item: QueueItem) {
    if (editingId === item.id) {
      setEditingId(null);
      return;
    }
    await loadSchema(item.collection);
    setEditDraft({ ...item.contentData });
    setEditingId(item.id);
  }

  async function handlePickAlternative(item: QueueItem, altIndex: number) {
    const res = await fetch(`/api/cms/curation/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "pick-alternative", alternativeIndex: altIndex }),
    });
    if (res.ok) {
      const updated = (await res.json()) as QueueItem;
      setItems((prev) => prev.map((i) => (i.id === item.id ? updated : i)));
      // If the field editor is open, refresh its draft to the swapped content
      if (editingId === item.id) setEditDraft({ ...updated.contentData });
    }
  }

  async function handleSaveFields(item: QueueItem) {
    const res = await fetch(`/api/cms/curation/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "update-fields", fields: editDraft }),
    });
    if (res.ok) {
      setItems((prev) =>
        prev.map((i) =>
          i.id === item.id
            ? { ...i, contentData: editDraft, title: (editDraft.title as string) ?? i.title }
            : i
        )
      );
      setEditingId(null);
    }
  }

  return (
    <div data-testid="curation-root">
    <fieldset disabled={readOnly} style={{ border: "none", padding: 0, margin: 0 }}>
    <div className="p-8 max-w-5xl">
      <TabTitle value={t("tools.curation.title")} />
      <div className="mb-8">
        <p className="text-muted-foreground font-mono text-xs tracking-widest uppercase mb-1">
          {t("tools.curation.ai")}
        </p>
        <h1 className="text-2xl font-bold text-foreground">{t("tools.curation.title")}</h1>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 border-b border-border">
        {TABS.map((tb) => (
          <button
            data-testid={`curation-tab-${tb.id}`}
            key={tb.id}
            type="button"
            onClick={() => switchTab(tb.id)}
            className={`px-4 py-2 text-sm font-medium -mb-px transition-colors ${
              tab === tb.id
                ? "border-b-2 border-primary text-primary"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {t(tb.label)}
            {(counts[tb.id] ?? 0) > 0 && (
              <span className="ml-1.5 text-xs bg-secondary text-secondary-foreground px-1.5 py-0.5 rounded-full">
                {counts[tb.id]}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Items */}
      {loading ? (
        <p className="text-sm text-muted-foreground">{t("tools.common.loading")}</p>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-border p-12 text-center text-muted-foreground">
          <Inbox className="w-12 h-12 mx-auto mb-4 opacity-20" />
          <p>{t("tools.curation.empty")}</p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-border bg-card p-4"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-status-warning shrink-0 animate-pulse" />
                    <p className="font-semibold text-foreground truncate">
                      {item.title}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <Badge variant="outline" className="bg-status-warning/10 text-status-warning border-status-warning/20 text-xs">{t("tools.curation.draftBadge")}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {item.agentName}
                    </span>
                    <Badge variant="secondary">{item.collection}</Badge>
                    <span className="text-xs text-muted-foreground">
                      {relativeTime(item.generatedAt, t)}
                    </span>
                    <span className="text-xs font-mono text-muted-foreground">
                      ${item.costUsd.toFixed(3)}
                    </span>
                    {item.seoScore != null && (
                      <Badge
                        variant={item.seoScore >= 80 ? "default" : "secondary"}
                      >
                        {t("tools.curation.seoBadge", { score: item.seoScore })}
                      </Badge>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    data-testid={`curation-speak-${item.id}`}
                    type="button"
                    title={speakingId === item.id ? t("tools.curation.stop") : t("tools.curation.readAloud")}
                    onClick={() => speakingId === item.id ? handleStop() : handleSpeak(item)}
                    className={`p-1.5 rounded-md hover:bg-secondary transition-colors ${speakingId === item.id ? "text-primary animate-pulse" : "text-muted-foreground"}`}
                  >
                    {speakingId === item.id ? <StopCircle className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                  {/* Preview is available in all tabs (not just ready) so
                      curators can also see what was approved/rejected. */}
                  <button
                    data-testid={`curation-preview-${item.id}`}
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    title={t("tools.curation.previewTitle")}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border hover:bg-secondary transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {t("tools.curation.preview")}
                  </button>
                  {!readOnly && (tab === "ready" || tab === "in_review") && (
                    <>
                      <button
                        data-testid={`curation-fields-${item.id}`}
                        type="button"
                        onClick={() => handleEditFields(item)}
                        title={t("tools.curation.fieldsTitle")}
                        className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition-colors ${editingId === item.id ? "border-primary text-primary bg-primary/10" : "border-border hover:bg-secondary"}`}
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        {t("tools.curation.fields")}
                      </button>
                      <button
                        data-testid={`curation-approve-${item.id}`}
                        type="button"
                        title={t("tools.curation.approvePublish")}
                        onClick={() => handleApprove(item.id)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-green-600 text-white hover:opacity-90 transition-opacity"
                      >
                        <Check className="w-3.5 h-3.5" />
                        {t("tools.curation.approve")}
                      </button>
                      {tab === "ready" && (
                        <button
                          data-testid={`curation-edit-${item.id}`}
                          type="button"
                          onClick={() => handleEditFirst(item)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border hover:bg-secondary transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          {t("tools.curation.edit")}
                        </button>
                      )}
                      {tab === "in_review" && (
                        <button
                          data-testid={`curation-open-editor-${item.id}`}
                          type="button"
                          onClick={() => handleEditFirst(item)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border border-border hover:bg-secondary transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          {t("tools.curation.openInEditor")}
                        </button>
                      )}
                      <button
                        data-testid={`curation-reject-${item.id}`}
                        type="button"
                        title={t("tools.curation.reject")}
                        onClick={() => setRejectingId(item.id)}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium bg-destructive/10 text-destructive hover:bg-destructive/20 transition-colors"
                      >
                        <X className="w-3.5 h-3.5" />
                        {t("tools.curation.reject")}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Multi-model alternatives (Phase 3) — chip row to swap which
                  model's output is the active one. The active output is always
                  contentData; clicking another chip calls pickAlternative which
                  swaps the picked alternative into contentData. */}
              {item.alternatives && item.alternatives.length > 0 && (
                <div className="mt-3 flex items-center gap-2 flex-wrap">
                  <span className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                    {t("tools.curation.models")}
                  </span>
                  {/* Active = primary contentData (always first chip) */}
                  <button
                    data-testid={`curation-model-active-${item.id}`}
                    type="button"
                    disabled
                    className="px-2 py-1 rounded-md text-[0.7rem] font-mono border border-primary text-primary bg-primary/10 cursor-default"
                    title={t("tools.curation.currentlySelected")}
                  >
                    {t("tools.curation.active")}
                  </button>
                  {item.alternatives.map((alt, i) => (
                    <button
                      data-testid={`curation-model-alt-${item.id}-${i}`}
                      key={`${alt.model}-${i}`}
                      type="button"
                      onClick={() => handlePickAlternative(item, i)}
                      disabled={readOnly || !(tab === "ready" || tab === "in_review")}
                      title={t("tools.curation.swapTo", { model: `${alt.model}${alt.costUsd ? ` ($${alt.costUsd.toFixed(4)})` : ""}` })}
                      className="px-2 py-1 rounded-md text-[0.7rem] font-mono border border-border hover:border-primary hover:bg-primary/5 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {shortModelName(alt.model)}
                      {alt.costUsd != null && (
                        <span className="ml-1 text-muted-foreground">
                          ${alt.costUsd.toFixed(3)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {/* Reject feedback inline */}
              {rejectingId === item.id && (
                <div className="mt-3 flex gap-2">
                  <textarea
                    data-testid={`curation-reject-feedback-${item.id}`}
                    value={rejectFeedback}
                    onChange={(e) => setRejectFeedback(e.target.value)}
                    placeholder={t("tools.curation.feedbackPlaceholder")}
                    rows={2}
                    className="flex-1 text-sm p-2 rounded-md border border-border bg-background resize-none"
                  />
                  <div className="flex flex-col gap-1">
                    <button
                      data-testid={`curation-reject-confirm-${item.id}`}
                      type="button"
                      onClick={() => handleReject(item.id)}
                      disabled={!rejectFeedback.trim()}
                      className="px-3 py-1.5 rounded-md text-xs bg-destructive text-white hover:opacity-90 disabled:opacity-50"
                    >
                      {t("tools.curation.confirm")}
                    </button>
                    <button
                      data-testid={`curation-reject-cancel-${item.id}`}
                      type="button"
                      onClick={() => {
                        setRejectingId(null);
                        setRejectFeedback("");
                      }}
                      className="px-3 py-1.5 rounded-md text-xs border border-border hover:bg-secondary"
                    >
                      {t("tools.curation.cancel")}
                    </button>
                  </div>
                </div>
              )}

              {/* Inline field editor */}
              {editingId === item.id && (
                <div className="mt-3 p-3 rounded-lg border border-primary/20 bg-primary/5 space-y-2">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("tools.curation.editFields")}</p>
                  {(schemas[item.collection] ?? [])
                    .filter((f) => !["content", "body", "richtext"].includes(f.type) && f.name !== "relatedPosts")
                    .map((field) => (
                      <div key={field.name} className="flex items-center gap-2">
                        <label style={{ fontSize: "0.72rem", fontWeight: 600, color: "var(--muted-foreground)", width: "7rem", flexShrink: 0, fontFamily: "monospace" }}>
                          {field.name}
                        </label>
                        {field.type === "select" && field.options ? (
                          <select
                            data-testid={`curation-field-select-${item.id}-${field.name}`}
                            value={String(editDraft[field.name] ?? "")}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, [field.name]: e.target.value }))}
                            style={{ flex: 1, padding: "0.25rem 0.5rem", borderRadius: "5px", border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontSize: "0.8rem" }}
                          >
                            <option value="">{t("tools.curation.none")}</option>
                            {field.options.map((o) => (
                              <option key={o.value} value={o.value}>{o.label}</option>
                            ))}
                          </select>
                        ) : field.type === "tags" ? (
                          <input
                            data-testid={`curation-field-tags-${item.id}-${field.name}`}
                            type="text"
                            value={((editDraft[field.name] as string[]) ?? []).join(", ")}
                            onChange={(e) =>
                              setEditDraft((prev) => ({
                                ...prev,
                                [field.name]: e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              }))
                            }
                            placeholder={t("tools.curation.tagsPlaceholder")}
                            style={{ flex: 1, padding: "0.25rem 0.5rem", borderRadius: "5px", border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontSize: "0.8rem" }}
                          />
                        ) : field.type === "boolean" ? (
                          <Checkbox
                            checked={Boolean(editDraft[field.name])}
                            onChange={(v) => setEditDraft((prev) => ({ ...prev, [field.name]: v }))}
                          />
                        ) : (
                          <input
                            data-testid={`curation-field-input-${item.id}-${field.name}`}
                            type={field.type === "date" ? "date" : field.type === "number" ? "number" : "text"}
                            value={String(editDraft[field.name] ?? "")}
                            onChange={(e) => setEditDraft((prev) => ({ ...prev, [field.name]: e.target.value }))}
                            style={{ flex: 1, padding: "0.25rem 0.5rem", borderRadius: "5px", border: "1px solid var(--border)", background: "var(--background)", color: "var(--foreground)", fontSize: "0.8rem" }}
                          />
                        )}
                      </div>
                    ))}
                  <div className="flex gap-2 pt-1">
                    <button
                      data-testid={`curation-field-save-${item.id}`}
                      type="button"
                      onClick={() => handleSaveFields(item)}
                      className="px-3 py-1.5 rounded-md text-xs bg-primary text-primary-foreground hover:opacity-90"
                    >
                      {t("tools.curation.saveFields")}
                    </button>
                    <button
                      data-testid={`curation-field-cancel-${item.id}`}
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="px-3 py-1.5 rounded-md text-xs border border-border hover:bg-secondary"
                    >
                      {t("tools.curation.cancel")}
                    </button>
                  </div>
                </div>
              )}

              {/* Show rejection feedback for rejected items */}
              {item.status === "rejected" && item.rejectionFeedback && (
                <p className="mt-2 text-xs text-destructive bg-destructive/5 p-2 rounded">
                  {t("tools.curation.feedback", { feedback: item.rejectionFeedback })}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>

    {/* Preview modal — full rendered post for the selected queue item */}
    {previewItem && (
      <div
        data-testid="curation-preview-modal-backdrop"
        onClick={() => setPreviewItem(null)}
        style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 100,
          display: "flex", alignItems: "flex-start", justifyContent: "center",
          padding: "3rem 1rem", overflowY: "auto",
        }}
      >
        <div
          data-testid="curation-preview-modal-content"
          onClick={(e) => e.stopPropagation()}
          style={{
            background: "var(--card)", color: "var(--foreground)",
            borderRadius: "12px", border: "1px solid var(--border)",
            width: "100%", maxWidth: "780px", padding: "2rem 2.5rem",
            position: "relative",
          }}
        >
          <button
            data-testid="curation-preview-modal-close"
            type="button"
            onClick={() => setPreviewItem(null)}
            title={t("tools.curation.closePreview")}
            style={{
              position: "absolute", top: "0.75rem", right: "0.75rem",
              background: "transparent", border: "none", cursor: "pointer",
              padding: "0.4rem", color: "var(--muted-foreground)",
              borderRadius: "6px",
            }}
            className="hover:bg-secondary"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Meta header */}
          <div style={{ marginBottom: "1.5rem", paddingBottom: "1rem", borderBottom: "1px solid var(--border)" }}>
            <p style={{ fontSize: "0.65rem", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--muted-foreground)", fontFamily: "monospace", margin: 0 }}>
              {previewItem.collection} · {previewItem.agentName} · {relativeTime(previewItem.generatedAt, t)}
            </p>
            <h1 style={{ fontSize: "2rem", fontWeight: 800, margin: "0.5rem 0 0", lineHeight: 1.15 }}>
              {(previewItem.contentData.title as string) || previewItem.title}
            </h1>
            {typeof previewItem.contentData.excerpt === "string" && previewItem.contentData.excerpt && (
              <p style={{ fontSize: "1.05rem", color: "var(--muted-foreground)", margin: "0.75rem 0 0", lineHeight: 1.5 }}>
                {previewItem.contentData.excerpt}
              </p>
            )}
            {Array.isArray(previewItem.contentData.tags) && (previewItem.contentData.tags as string[]).length > 0 && (
              <div style={{ marginTop: "0.75rem", display: "flex", flexWrap: "wrap", gap: "0.35rem" }}>
                {(previewItem.contentData.tags as string[]).map((tag) => (
                  <span key={tag} style={{
                    fontSize: "0.65rem", padding: "0.15rem 0.5rem", borderRadius: "9999px",
                    background: "var(--secondary)", color: "var(--secondary-foreground)",
                  }}>{tag}</span>
                ))}
              </div>
            )}
          </div>

          {/* Body */}
          <div
            style={{ fontSize: "0.95rem", lineHeight: 1.7 }}
            dangerouslySetInnerHTML={{
              __html: renderMarkdown(
                String(
                  (previewItem.contentData.content as string) ??
                  (previewItem.contentData.body as string) ??
                  "",
                ),
              ),
            }}
          />

          {/* Footer with cost / SEO chip */}
          <div style={{ marginTop: "2rem", paddingTop: "1rem", borderTop: "1px solid var(--border)", display: "flex", gap: "1rem", fontSize: "0.7rem", color: "var(--muted-foreground)", fontFamily: "monospace" }}>
            <span>{t("tools.curation.cost", { cost: `$${previewItem.costUsd.toFixed(4)}` })}</span>
            {previewItem.seoScore != null && <span>{t("tools.curation.seo", { score: previewItem.seoScore })}</span>}
            <span>{t("tools.curation.slug", { slug: previewItem.slug })}</span>
          </div>
        </div>
      </div>
    )}
    </fieldset>
    </div>
  );
}
