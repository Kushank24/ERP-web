"use client";

import { useState, useEffect, useCallback, FormEvent, ChangeEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, apiFormData, API } from "@/lib/api";

// ─── Types ────────────────────────────────────────────────────────────────────

type PostStatus = "draft" | "scheduled" | "posted" | "failed";

type Post = {
  id: number;
  content: string;
  image_path: string | null;
  status: PostStatus;
  scheduled_for: string | null;
  posted_at: string | null;
  linkedin_post_urn: string | null;
  error_message: string | null;
  created_by: string | null;
  created_at: string;
};

type ConnectionStatus = {
  connected: boolean;
  organization_urn?: string;
  connected_by?: string;
  connected_at?: string;
  expires_at?: string;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const STATUS_STYLE: Record<PostStatus, string> = {
  draft:     "bg-slate-500/15 text-slate-400 border-slate-500/30",
  scheduled: "bg-blue-500/15 text-blue-400 border-blue-500/30",
  posted:    "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  failed:    "bg-red-500/15 text-red-400 border-red-500/30",
};

function StatusBadge({ status }: { status: PostStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${STATUS_STYLE[status]}`}>
      {status}
    </span>
  );
}

function fmtDate(d: string | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString();
}

const input = "w-full rounded-lg border border-surface-border bg-[#0b0f14] px-3 py-2 text-sm text-white outline-none focus:border-accent/50 placeholder-slate-600";
const sectionCard = "rounded-xl border border-surface-border bg-surface-card";

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function LinkedInMarketingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [connection, setConnection] = useState<ConnectionStatus>({ connected: false });
  const [connLoading, setConnLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [connError, setConnError] = useState<string | null>(null);

  const [posts, setPosts] = useState<Post[]>([]);
  const [listLoading, setListLoading] = useState(true);

  const [content, setContent] = useState("");
  const [imagePath, setImagePath] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [scheduleFor, setScheduleFor] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<number | null>(null);

  // ── data loaders ─────────────────────────────────────────────────────────
  const loadConnection = useCallback(() => {
    api<ConnectionStatus>("/api/v1/linkedin-marketing/status")
      .then(d => { setConnection(d); setConnLoading(false); })
      .catch(() => setConnLoading(false));
  }, []);

  const loadPosts = useCallback(() => {
    api<Post[]>("/api/v1/linkedin-marketing")
      .then(d => { setPosts(d); setListLoading(false); })
      .catch(() => setListLoading(false));
  }, []);

  useEffect(() => {
    loadConnection();
    loadPosts();
  }, [loadConnection, loadPosts]);

  // ── OAuth redirect handling (?connected=1 / ?error=...) ─────────────────
  useEffect(() => {
    const connected = searchParams.get("connected");
    const error = searchParams.get("error");
    if (connected) {
      loadConnection();
      router.replace("/linkedin-marketing");
    } else if (error) {
      setConnError(decodeURIComponent(error));
      router.replace("/linkedin-marketing");
    }
  }, [searchParams, router, loadConnection]);

  // ── connect / disconnect ─────────────────────────────────────────────────
  async function handleConnect() {
    setConnecting(true);
    setConnError(null);
    try {
      const data = await api<{ url: string }>("/api/v1/linkedin-marketing/oauth/authorize");
      window.location.href = data.url;
    } catch (err) {
      setConnError(err instanceof Error ? err.message : "Failed to start LinkedIn connection.");
      setConnecting(false);
    }
  }

  async function handleDisconnect() {
    if (!confirm("Disconnect LinkedIn? Scheduled posts will fail to publish until reconnected.")) return;
    try {
      await api("/api/v1/linkedin-marketing/disconnect", { method: "POST" });
      loadConnection();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to disconnect.");
    }
  }

  // ── image upload ─────────────────────────────────────────────────────────
  async function handleImageChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const data = await apiFormData<{ path: string; url: string }>(
        "/api/v1/linkedin-marketing/upload-image",
        formData,
      );
      setImagePath(data.path);
      setImageUrl(`${API.replace(/\/$/, "")}${data.url}`);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Image upload failed.");
    } finally {
      setUploading(false);
    }
  }

  // ── compose ───────────────────────────────────────────────────────────────
  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!content.trim()) return;
    setSaving(true);
    setSaveError(null);
    try {
      await api("/api/v1/linkedin-marketing", {
        method: "POST",
        json: {
          content,
          image_path: imagePath,
          scheduled_for: scheduleFor ? new Date(scheduleFor).toISOString() : null,
        },
      });
      setContent("");
      setImagePath(null);
      setImageUrl(null);
      setScheduleFor("");
      loadPosts();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save post.");
    } finally {
      setSaving(false);
    }
  }

  async function handlePublishNow(id: number) {
    if (!confirm("Publish this post to LinkedIn right now?")) return;
    setPublishingId(id);
    try {
      await api(`/api/v1/linkedin-marketing/${id}/publish`, { method: "POST" });
      loadPosts();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Publish failed.");
      loadPosts();
    } finally {
      setPublishingId(null);
    }
  }

  async function handleDelete(id: number) {
    if (!confirm("Delete this post?")) return;
    try {
      await api(`/api/v1/linkedin-marketing/${id}`, { method: "DELETE" });
      setPosts(prev => prev.filter(p => p.id !== id));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  // ─── render ───────────────────────────────────────────────────────────────
  return (
    <div className="space-y-6">
      {/* ── Page header ── */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">LinkedIn Marketing</h1>
        <p className="mt-1 text-sm text-slate-500">Compose, schedule, and publish posts to the E-Safe LinkedIn company page.</p>
      </div>

      {connError && (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">⚠ {connError}</div>
      )}

      {/* ── Connection card ── */}
      <div className={`${sectionCard} p-5`}>
        {connLoading ? (
          <p className="text-sm text-slate-500">Checking LinkedIn connection…</p>
        ) : connection.connected ? (
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-emerald-400">✓ Connected to LinkedIn</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {connection.organization_urn} · connected by {connection.connected_by ?? "—"} on {fmtDate(connection.connected_at)}
              </p>
            </div>
            <button onClick={handleDisconnect}
              className="shrink-0 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-1.5 text-xs font-semibold text-red-400 transition hover:border-red-400">
              Disconnect
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-white">LinkedIn is not connected</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Connect the company page to enable publishing. Requires LINKEDIN_CLIENT_ID / SECRET / ORGANIZATION_ID
                configured on the backend, and LinkedIn approval of the Community Management API — see LINKEDIN_SETUP.md.
              </p>
            </div>
            <button onClick={handleConnect} disabled={connecting}
              className="shrink-0 rounded-lg bg-accent px-4 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50">
              {connecting ? "Redirecting…" : "Connect LinkedIn"}
            </button>
          </div>
        )}
      </div>

      {/* ── Compose form ── */}
      <form onSubmit={handleSave} className="space-y-5">
        {saveError && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">⚠ {saveError}</div>
        )}

        <div className={sectionCard}>
          <div className="border-b border-surface-border px-5 py-3">
            <h2 className="text-sm font-semibold text-white">Compose</h2>
          </div>
          <div className="space-y-4 p-5">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">Post text <span className="text-red-400">*</span></label>
              <textarea rows={6} required maxLength={3000} value={content} onChange={e => setContent(e.target.value)}
                className={`${input} resize-y`}
                placeholder="Share an update, project win, or announcement…" />
              <p className="mt-1 text-right text-[10px] text-slate-600">{content.length} / 3000</p>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">Image (optional)</label>
              <div className="flex items-center gap-3">
                <label className="cursor-pointer rounded-lg border border-surface-border px-4 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-400 hover:text-white">
                  {uploading ? "Uploading…" : imagePath ? "Replace image" : "Choose image"}
                  <input type="file" accept=".jpg,.jpeg,.png,.webp" className="hidden" onChange={handleImageChange} disabled={uploading} />
                </label>
                {imagePath && (
                  <button type="button" onClick={() => { setImagePath(null); setImageUrl(null); }}
                    className="text-[11px] text-slate-500 hover:text-white hover:underline">
                    Remove
                  </button>
                )}
              </div>
              {imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="Post preview" className="mt-3 max-h-48 rounded-lg border border-surface-border object-contain" />
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-400">
                Schedule for <span className="text-slate-600 font-normal">— leave blank to save as a draft</span>
              </label>
              <input type="datetime-local" value={scheduleFor} onChange={e => setScheduleFor(e.target.value)}
                className={`${input} max-w-xs`} />
            </div>
          </div>
        </div>

        <div className={`${sectionCard} p-5`}>
          <div className="flex items-center justify-between">
            <p className="text-sm text-slate-400">
              {scheduleFor ? `Will be published at ${fmtDate(new Date(scheduleFor).toISOString())}` : "Saved as a draft you can publish later"}
            </p>
            <button type="submit" disabled={saving || !content.trim()}
              className="flex items-center gap-2 rounded-lg bg-accent px-6 py-2.5 text-sm font-semibold text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50">
              {saving ? (
                <><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" /> Saving…</>
              ) : scheduleFor ? "Schedule Post" : "Save Draft"}
            </button>
          </div>
        </div>
      </form>

      {/* ── Post history ── */}
      <div className={sectionCard}>
        <div className="border-b border-surface-border px-5 py-3">
          <h2 className="text-sm font-semibold text-white">Posts</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-surface-border bg-[#0f1419]/80">
              <tr>
                {["Content", "Status", "Scheduled", "Posted", "Created by", ""].map((h, i) => (
                  <th key={i} className="px-4 py-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500 whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {listLoading ? (
                <tr><td colSpan={6} className="px-4 py-8 text-center text-sm text-slate-600">Loading…</td></tr>
              ) : posts.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-12 text-center text-sm text-slate-600">No posts yet.</td></tr>
              ) : (
                posts.map(p => (
                  <tr key={p.id} className="border-b border-surface-border/40 last:border-b-0 hover:bg-white/[0.02]">
                    <td className="px-4 py-3 text-sm font-medium text-white">
                      <p className="max-w-[18rem] truncate" title={p.content}>{p.content}</p>
                      {p.status === "failed" && p.error_message && (
                        <p className="mt-0.5 max-w-[20rem] truncate text-[10px] text-red-400" title={p.error_message}>
                          ⚠ {p.error_message}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3"><StatusBadge status={p.status} /></td>
                    <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">{fmtDate(p.scheduled_for)}</td>
                    <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">{fmtDate(p.posted_at)}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{p.created_by ?? "—"}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        {(p.status === "draft" || p.status === "scheduled" || p.status === "failed") && (
                          <button type="button" onClick={() => handlePublishNow(p.id)} disabled={publishingId === p.id}
                            className="rounded px-2 py-1 text-[11px] text-accent transition hover:bg-accent/10 disabled:opacity-50">
                            {publishingId === p.id ? "Publishing…" : "Publish now"}
                          </button>
                        )}
                        {p.status !== "posted" && (
                          <button type="button" onClick={() => handleDelete(p.id)} title="Delete post"
                            className="rounded px-2 py-1 text-[11px] text-slate-600 transition hover:bg-red-500/10 hover:text-red-400">
                            Delete
                          </button>
                        )}
                        {p.status === "posted" && p.linkedin_post_urn && (
                          <span className="text-[10px] text-slate-600">{p.linkedin_post_urn}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
