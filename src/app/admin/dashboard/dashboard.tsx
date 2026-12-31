"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { DOCS_MD, DOCS_SUMMARY_MD } from "@/content/docs";

// ── Types ────────────────────────────────────────────────────────────────────
type KeyRow = {
  id: number;
  name: string;
  key_prefix: string;
  is_active: number;
  hourly_limit: number | null;
  created_at: number;
  last_used_at: number | null;
  task_count: number;
};
type MaskedSecret = { set: boolean; source: "db" | "env" | null; last4: string };
type Settings = {
  llm: { baseUrl: string; model: string; apiKey: MaskedSecret };
  stt: { baseUrl: string; model: string; apiKey: MaskedSecret; inheritsLlm: boolean };
  e2b: { template: string; apiKey: MaskedSecret };
  browser: {
    proxy: { server: string; username: string; hasPassword: boolean };
    userAgent: string;
    navTimeoutMs: number;
    waitMs: number;
  };
  solve: { timeoutMs: number; tasksPerHour: number };
};
type Task = {
  id: string;
  task_type: string;
  status: string;
  website_url: string | null;
  request: Record<string, unknown>;
  solution: Record<string, unknown> | null;
  error_code: string | null;
  error: string | null;
  created_at: number;
  duration_ms: number | null;
};
type Usage = {
  total: number;
  last24h: number;
  last7d: number;
  ready: number;
  failed: number;
  avgDurationMs: number | null;
  byType: Record<string, { total: number; ready: number; failed: number }>;
};
type Overview = {
  usage: Usage;
  ready: { llm: boolean; stt: boolean; e2b: boolean };
  settings: Settings;
  solvers: { type: string; title: string; description: string; needs: string }[];
};

type Tab = "overview" | "keys" | "settings" | "docs" | "tasks";

// ── Helpers ──────────────────────────────────────────────────────────────────
async function api<T = Record<string, unknown>>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (res.status === 401) {
    window.location.href = "/admin";
    throw new Error("Session expired");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; errorDescription?: string };
  if (!res.ok) throw new Error(data.error ?? data.errorDescription ?? `HTTP ${res.status}`);
  return data;
}

const fmtTime = (ms: number | null) => {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
};
const fmtDate = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "—");
const short = (s: string | null | undefined, n = 64) => (s ? (s.length > n ? s.slice(0, n - 1) + "…" : s) : "—");

async function copyText(text: string, onDone: (ok: boolean) => void) {
  try {
    await navigator.clipboard.writeText(text);
    onDone(true);
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
      onDone(true);
    } catch {
      onDone(false);
    }
  }
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback((label: string, text: string) => {
    copyText(text, (ok) => {
      if (!ok) return;
      setCopied(label);
      setTimeout(() => setCopied((c) => (c === label ? null : c)), 1600);
    });
  }, []);
  return { copied, copy };
}

function SecretBadge({ s }: { s: MaskedSecret }) {
  if (!s.set) return <span className="badge danger">missing</span>;
  return (
    <span className="badge ok">
      {s.source === "env" ? "from env" : "saved"} · ••••{s.last4}
    </span>
  );
}

// ── Shell ────────────────────────────────────────────────────────────────────
export function Dashboard() {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setOverview(await api<Overview>("/api/admin/overview"));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/admin");
    router.refresh();
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "keys", label: "API Keys" },
    { id: "settings", label: "Settings" },
    { id: "docs", label: "Docs" },
    { id: "tasks", label: "Tasks" },
  ];

  return (
    <>
      <header className="topbar">
        <div className="brand">
          <span className="dot" />
          captcha service
          <span className="env">/admin</span>
        </div>
        <div className="row">
          <span className="muted small">
            base URL <code>{typeof window !== "undefined" ? window.location.origin : ""}/api</code>
          </span>
          <button className="btn btn-sm" onClick={logout} type="button">
            Sign out
          </button>
        </div>
      </header>
      <main className="container">
        <div className="tabs">
          {tabs.map((t) => (
            <button
              key={t.id}
              className={`tab ${tab === t.id ? "active" : ""}`}
              onClick={() => {
                setTab(t.id);
                setError(null);
              }}
              type="button"
            >
              {t.label}
            </button>
          ))}
        </div>
        {error && <div className="alert danger">{error}</div>}

        {tab === "overview" && <OverviewTab data={overview} onRefresh={loadOverview} onGoSettings={() => setTab("settings")} />}
        {tab === "keys" && <KeysTab />}
        {tab === "settings" && <SettingsTab initial={overview?.settings ?? null} onSaved={loadOverview} />}
        {tab === "docs" && <DocsTab baseUrl={typeof window !== "undefined" ? window.location.origin : ""} />}
        {tab === "tasks" && <TasksTab />}
      </main>
    </>
  );
}

// ── Overview ─────────────────────────────────────────────────────────────────
function OverviewTab({ data, onRefresh, onGoSettings }: { data: Overview | null; onRefresh: () => void; onGoSettings: () => void }) {
  if (!data) return <p className="muted">Loading…</p>;
  const { usage, ready, solvers } = data;
  const successRate = usage.total ? Math.round((usage.ready / usage.total) * 100) : null;
  return (
    <>
      <div className="row between">
        <div>
          <h1>Overview</h1>
          <p className="muted">Usage across all API keys, integration status and supported task types.</p>
        </div>
        <button className="btn btn-sm" onClick={onRefresh} type="button">
          Refresh
        </button>
      </div>

      <div className="grid4" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="label">Tasks · 24h</div>
          <div className="stat">{usage.last24h}</div>
          <div className="muted small">{usage.total} total · {usage.last7d} in 7 days</div>
        </div>
        <div className="card">
          <div className="label">Solved</div>
          <div className="stat" style={{ color: "var(--ok)" }}>
            {usage.ready}
          </div>
          <div className="muted small">{usage.failed} failed{successRate != null ? ` · ${successRate}% success` : ""}</div>
        </div>
        <div className="card">
          <div className="label">Avg. solve time</div>
          <div className="stat">{fmtTime(usage.avgDurationMs)}</div>
          <div className="muted small">per task</div>
        </div>
        <div className="card">
          <div className="label">Integrations</div>
          <div className="row" style={{ marginTop: 8 }}>
            <span className={`badge ${ready.llm ? "ok" : "danger"}`}>vision {ready.llm ? "ready" : "missing"}</span>
            <span className={`badge ${ready.stt ? "ok" : "danger"}`}>speech {ready.stt ? "ready" : "missing"}</span>
            <span className={`badge ${ready.e2b ? "ok" : "danger"}`}>e2b {ready.e2b ? "ready" : "missing"}</span>
          </div>
          {(!ready.llm || !ready.e2b) && (
            <p className="small muted" style={{ marginTop: 10 }}>
              Complete <a href="#" onClick={(e) => { e.preventDefault(); onGoSettings(); }}>Settings</a> to enable every task type.
            </p>
          )}
        </div>
      </div>

      <h2>Task types</h2>
      <table className="table">
        <thead>
          <tr>
            <th>Type</th>
            <th>Needs</th>
            <th>Solved / failed</th>
            <th>Description</th>
          </tr>
        </thead>
        <tbody>
          {solvers.map((s) => {
            const u = usage.byType[s.type] ?? { total: 0, ready: 0, failed: 0 };
            const needOk = s.needs === "none" || ready[s.needs as "llm" | "stt" | "e2b"];
            return (
              <tr key={s.type}>
                <td className="mono">{s.type}</td>
                <td>
                  <span className={`badge ${needOk ? "muted" : "warn"}`}>{s.needs === "none" ? "built-in" : s.needs}</span>
                </td>
                <td className="mono">
                  {u.ready} / {u.failed}
                </td>
                <td className="muted">{s.title}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

// ── API Keys ─────────────────────────────────────────────────────────────────
function KeysTab() {
  const [keys, setKeys] = useState<KeyRow[] | null>(null);
  const [name, setName] = useState("");
  const [keyLimit, setKeyLimit] = useState("");
  const [limitDraft, setLimitDraft] = useState<Record<number, string>>({});
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { copied, copy } = useCopy();

  const load = useCallback(async () => {
    try {
      const data = await api<{ keys: KeyRow[] }>("/api/admin/keys");
      setKeys(data.keys);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api<{ key: { name: string; key: string } }>("/api/admin/keys", {
        method: "POST",
        body: JSON.stringify({ name, hourlyLimit: keyLimit.trim() === "" ? null : Number(keyLimit) }),
      });
      setCreated(data.key);
      setName("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function saveLimit(id: number) {
    const draft = (limitDraft[id] ?? "").trim();
    const limit = draft === "" ? null : Number(draft);
    if (limit !== null && (!Number.isInteger(limit) || limit < 1)) {
      setError("Per-key limit must be a whole number of tasks per hour (or blank for the global limit).");
      return;
    }
    setError(null);
    try {
      const data = await api<{ keys: KeyRow[] }>("/api/admin/keys", {
        method: "PATCH",
        body: JSON.stringify({ id, hourlyLimit: limit }),
      });
      setKeys(data.keys);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function setActive(id: number, active: boolean) {
    const data = await api<{ keys: KeyRow[] }>("/api/admin/keys", {
      method: "PATCH",
      body: JSON.stringify({ id, active }),
    });
    setKeys(data.keys);
  }

  async function remove(id: number) {
    if (!window.confirm("Delete this key permanently? Scripts using it will stop working.")) return;
    const data = await api<{ keys: KeyRow[] }>("/api/admin/keys", { method: "DELETE", body: JSON.stringify({ id }) });
    setKeys(data.keys);
  }

  return (
    <>
      <h1>API Keys</h1>
      <p className="muted">Create one key per script or agent so you can revoke them independently. The full key is shown once.</p>

      <div className="grid2" style={{ marginTop: 14 }}>
        <form className="card" onSubmit={create}>
          <h3>New key</h3>
          <div className="field">
            <label htmlFor="keyname">Name</label>
            <input
              id="keyname"
              className="input"
              placeholder="e.g. chatgpt-testing"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              required
            />
            <span className="hint">Give the key a name you will recognise later.</span>
          </div>
          <div className="field">
            <label htmlFor="keylimit">Hourly limit (optional)</label>
            <input
              id="keylimit"
              className="input mono"
              type="number"
              min={1}
              placeholder="global limit"
              value={keyLimit}
              onChange={(e) => setKeyLimit(e.target.value)}
            />
            <span className="hint">Max tasks/hour for this key only. Leave blank to use the global limit.</span>
          </div>
          {error && <div className="alert danger">{error}</div>}
          <button className="btn btn-primary" disabled={busy || !name.trim()} type="submit">
            {busy ? "Creating…" : "Create key"}
          </button>
        </form>

        {created && (
          <div className="card">
            <h3>Key created · {created.name}</h3>
            <p className="small muted">Copy it now — it is never shown again.</p>
            <pre style={{ wordBreak: "break-all", whiteSpace: "pre-wrap" }}>{created.key}</pre>
            <div className="row">
              <button className="btn btn-primary btn-sm" onClick={() => copy("key", created.key)} type="button">
                {copied === "key" ? "Copied ✓" : "Copy key"}
              </button>
              <button className="btn btn-sm" onClick={() => setCreated(null)} type="button">
                Dismiss
              </button>
            </div>
          </div>
        )}
      </div>

      <h2>Existing keys</h2>
      {!keys ? (
        <p className="muted">Loading…</p>
      ) : keys.length === 0 ? (
        <p className="muted">No keys yet.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Key</th>
              <th>Status</th>
              <th>Tasks</th>
              <th>Limit / hour</th>
              <th>Last used</th>
              <th>Created</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td className="mono">{k.key_prefix}…</td>
                <td>
                  <span className={`badge ${k.is_active ? "ok" : "danger"}`}>{k.is_active ? "active" : "revoked"}</span>
                </td>
                <td className="mono">{k.task_count}</td>
                <td>
                  <span className="row" style={{ flexWrap: "nowrap" }}>
                    <input
                      className="input mono"
                      style={{ width: 86, padding: "4px 8px" }}
                      type="number"
                      min={1}
                      placeholder="global"
                      defaultValue={k.hourly_limit ?? ""}
                      onChange={(e) => setLimitDraft((d) => ({ ...d, [k.id]: e.target.value }))}
                    />
                    <button className="btn btn-sm" onClick={() => saveLimit(k.id)} type="button" disabled={!(k.id in limitDraft)}>
                      Set
                    </button>
                  </span>
                </td>
                <td className="muted small">{fmtDate(k.last_used_at)}</td>
                <td className="muted small">{fmtDate(k.created_at)}</td>
                <td className="row" style={{ flexWrap: "nowrap" }}>
                  <button className="btn btn-sm" onClick={() => setActive(k.id, !k.is_active)} type="button">
                    {k.is_active ? "Revoke" : "Restore"}
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => remove(k.id)} type="button">
                    Delete
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// ── Settings ─────────────────────────────────────────────────────────────────
type GroupForm = {
  llm: Record<string, string>;
  stt: Record<string, string>;
  e2b: Record<string, string>;
  browser: Record<string, string>;
  solve: Record<string, string>;
};

function SettingsTab({ initial, onSaved }: { initial: Settings | null; onSaved: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(initial);
  const [form, setForm] = useState<GroupForm>({ llm: {}, stt: {}, e2b: {}, browser: {}, solve: {} });
  const [status, setStatus] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [e2bTest, setE2bTest] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (!settings && initial) setSettings(initial);
  }, [initial, settings]);

  useEffect(() => {
    if (!settings) return;
    setForm((f) => ({
      llm: { baseUrl: settings.llm.baseUrl, model: settings.llm.model, apiKey: "" },
      stt: { baseUrl: settings.stt.baseUrl, model: settings.stt.model, apiKey: "" },
      e2b: { template: settings.e2b.template, apiKey: "" },
      browser: {
        proxyServer: settings.browser.proxy.server,
        proxyUsername: settings.browser.proxy.username,
        proxyPassword: "",
        userAgent: settings.browser.userAgent,
        navTimeoutMs: String(settings.browser.navTimeoutMs),
        waitMs: String(settings.browser.waitMs),
      },
      solve: { timeoutMs: String(settings.solve.timeoutMs), tasksPerHour: String(settings.solve.tasksPerHour) },
    }));
  }, [settings]);

  async function save(group: keyof GroupForm) {
    setStatus((s) => ({ ...s, [group]: { ok: true, msg: "Saving…" } }));
    try {
      const values: Record<string, unknown> = {};
      if (group === "browser") {
        const f = form.browser;
        values.proxy = { server: f.proxyServer, username: f.proxyUsername, password: f.proxyPassword };
        values.userAgent = f.userAgent;
        if (f.navTimeoutMs !== "") values.navTimeoutMs = Number(f.navTimeoutMs);
        if (f.waitMs !== "") values.waitMs = Number(f.waitMs);
      } else {
        for (const [k, v] of Object.entries(form[group])) {
          if (group === "solve") {
            if (v !== "") values[k] = Number(v);
          } else {
            values[k] = v; // "" clears a field server-side
          }
        }
      }
      const data = await api<{ settings: Settings }>("/api/admin/settings", {
        method: "PUT",
        body: JSON.stringify({ group, values }),
      });
      setSettings(data.settings);
      setStatus((s) => ({ ...s, [group]: { ok: true, msg: "Saved ✓" } }));
      onSaved();
    } catch (e) {
      setStatus((s) => ({ ...s, [group]: { ok: false, msg: (e as Error).message } }));
    }
    setTimeout(() => setStatus((s) => ({ ...s, [group]: { ok: true, msg: "" } })), 2500);
  }

  async function runE2bTest() {
    setTesting(true);
    setE2bTest(null);
    try {
      const data = await api<{ result: { ok: boolean; detail: string; tookMs: number } }>("/api/admin/e2b-test", { method: "POST" });
      setE2bTest(`${data.result.detail} (${fmtTime(data.result.tookMs)})`);
    } catch (e) {
      setE2bTest(`Failed: ${(e as Error).message}`);
    } finally {
      setTesting(false);
    }
  }

  if (!settings) return <p className="muted">Loading…</p>;
  const set = (g: keyof GroupForm, k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [g]: { ...f[g], [k]: e.target.value } }));

  return (
    <>
      <h1>Settings</h1>
      <p className="muted">
        Secrets are encrypted before they are stored in Turso (AES-256-GCM, key derived from <code>APP_SECRET</code>). Values left empty fall
        back to the environment variables set in Vercel.
      </p>

      <div className="grid2" style={{ marginTop: 14 }}>
        <div className="card">
          <div className="row between">
            <h3 style={{ margin: 0 }}>Vision model (OpenAI-compatible)</h3>
            <SecretBadge s={settings.llm.apiKey} />
          </div>
          <p className="small muted">Used by ImageToTextTask and GridSelectTask. Must accept image inputs.</p>
          <div className="field">
            <label>Base URL</label>
            <input className="input mono" value={form.llm.baseUrl} onChange={set("llm", "baseUrl")} placeholder="https://api.openai.com/v1" />
          </div>
          <div className="field">
            <label>Model</label>
            <input className="input mono" value={form.llm.model} onChange={set("llm", "model")} placeholder="gpt-4o-mini" />
          </div>
          <div className="field">
            <label>API key</label>
            <input
              className="input mono"
              type="password"
              value={form.llm.apiKey}
              onChange={set("llm", "apiKey")}
              placeholder={settings.llm.apiKey.set ? `leave blank to keep current (••••${settings.llm.apiKey.last4})` : "sk-…"}
              autoComplete="off"
            />
          </div>
          <div className="row between">
            <span className={`small ${status.llm?.ok ? "muted" : ""}`} style={{ color: status.llm && !status.llm.ok ? "var(--danger)" : undefined }}>
              {status.llm?.msg}
            </span>
            <button className="btn btn-primary btn-sm" onClick={() => save("llm")} type="button">
              Save
            </button>
          </div>
        </div>

        <div className="card">
          <div className="row between">
            <h3 style={{ margin: 0 }}>Speech-to-text (OpenAI-compatible)</h3>
            <SecretBadge s={settings.stt.apiKey} />
          </div>
          <p className="small muted">
            Used by AudioToTextTask. <code>/audio/transcriptions</code> endpoint (Whisper-style).{settings.stt.inheritsLlm ? " Currently inheriting the vision model's URL + key." : ""}
          </p>
          <div className="field">
            <label>Base URL</label>
            <input className="input mono" value={form.stt.baseUrl} onChange={set("stt", "baseUrl")} placeholder="leave blank to reuse the vision model's" />
          </div>
          <div className="field">
            <label>Model</label>
            <input className="input mono" value={form.stt.model} onChange={set("stt", "model")} placeholder="whisper-1" />
          </div>
          <div className="field">
            <label>API key</label>
            <input
              className="input mono"
              type="password"
              value={form.stt.apiKey}
              onChange={set("stt", "apiKey")}
              placeholder={settings.stt.apiKey.set ? `leave blank to keep current (••••${settings.stt.apiKey.last4})` : "leave blank to reuse the vision model's"}
              autoComplete="off"
            />
          </div>
          <div className="row between">
            <span className="small" style={{ color: status.stt && !status.stt.ok ? "var(--danger)" : undefined }}>
              {status.stt?.msg}
            </span>
            <button className="btn btn-primary btn-sm" onClick={() => save("stt")} type="button">
              Save
            </button>
          </div>
        </div>

        <div className="card">
          <div className="row between">
            <h3 style={{ margin: 0 }}>E2B sandboxes</h3>
            <SecretBadge s={settings.e2b.apiKey} />
          </div>
          <p className="small muted">
            Used by TurnstileTask, AntiCloudflareTask and RecaptchaV2Task. Build the browser template once with{" "}
            <code>npm run e2b:template</code>.
          </p>
          <div className="field">
            <label>API key</label>
            <input
              className="input mono"
              type="password"
              value={form.e2b.apiKey}
              onChange={set("e2b", "apiKey")}
              placeholder={settings.e2b.apiKey.set ? `leave blank to keep current (••••${settings.e2b.apiKey.last4})` : "e2b_…"}
              autoComplete="off"
            />
          </div>
          <div className="field">
            <label>Template name</label>
            <input className="input mono" value={form.e2b.template} onChange={set("e2b", "template")} placeholder="playwright" />
          </div>
          <div className="row between">
            <span className="small" style={{ color: status.e2b && !status.e2b.ok ? "var(--danger)" : undefined }}>
              {status.e2b?.msg}
            </span>
            <button className="btn btn-primary btn-sm" onClick={() => save("e2b")} type="button">
              Save
            </button>
          </div>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn btn-sm" onClick={runE2bTest} disabled={testing || !settings.e2b.apiKey.set} type="button">
              {testing ? "Starting sandbox + Chromium…" : "Test sandbox"}
            </button>
            {e2bTest && <span className="small muted">{e2bTest}</span>}
          </div>
        </div>

        <div className="card">
          <div className="row between">
            <h3 style={{ margin: 0 }}>Browser defaults</h3>
            <span className={`badge ${settings.browser.proxy.server ? "ok" : "muted"}`}>
              {settings.browser.proxy.server ? "proxy on" : "no proxy"}
            </span>
          </div>
          <p className="small muted">
            Defaults for every browser task (Turnstile, Cloudflare, reCAPTCHA). A task can still override them per request.
          </p>
          <div className="field">
            <label>Proxy server</label>
            <input className="input mono" value={form.browser.proxyServer} onChange={set("browser", "proxyServer")} placeholder="http://host:port" />
          </div>
          <div className="grid2">
            <div className="field">
              <label>Proxy username</label>
              <input className="input mono" value={form.browser.proxyUsername} onChange={set("browser", "proxyUsername")} placeholder="(optional)" />
            </div>
            <div className="field">
              <label>Proxy password</label>
              <input
                className="input mono"
                type="password"
                value={form.browser.proxyPassword}
                onChange={set("browser", "proxyPassword")}
                placeholder={settings.browser.proxy.hasPassword ? "leave blank to keep current" : "(optional)"}
                autoComplete="off"
              />
            </div>
          </div>
          <div className="field">
            <label>User-Agent (blank = real Chromium default)</label>
            <input className="input mono" value={form.browser.userAgent} onChange={set("browser", "userAgent")} placeholder="Mozilla/5.0 …" />
          </div>
          <div className="grid2">
            <div className="field">
              <label>Navigation timeout (ms)</label>
              <input className="input mono" type="number" min={10000} max={90000} step={1000} value={form.browser.navTimeoutMs} onChange={set("browser", "navTimeoutMs")} />
            </div>
            <div className="field">
              <label>Wait for widget (ms)</label>
              <input className="input mono" type="number" min={5000} max={180000} step={1000} value={form.browser.waitMs} onChange={set("browser", "waitMs")} />
            </div>
          </div>
          <div className="row between">
            <span className="small" style={{ color: status.browser && !status.browser.ok ? "var(--danger)" : undefined }}>
              {status.browser?.msg}
            </span>
            <button className="btn btn-primary btn-sm" onClick={() => save("browser")} type="button">
              Save
            </button>
          </div>
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Limits</h3>
          <div className="field">
            <label>Solve deadline (ms)</label>
            <input className="input mono" type="number" min={5000} max={240000} step={1000} value={form.solve.timeoutMs} onChange={set("solve", "timeoutMs")} />
            <span className="hint">Max time spent on one task. 5 000 – 240 000.</span>
          </div>
          <div className="field">
            <label>Tasks per hour, per key</label>
            <input className="input mono" type="number" min={1} max={100000} value={form.solve.tasksPerHour} onChange={set("solve", "tasksPerHour")} />
          </div>
          <div className="row between">
            <span className="small" style={{ color: status.solve && !status.solve.ok ? "var(--danger)" : undefined }}>
              {status.solve?.msg}
            </span>
            <button className="btn btn-primary btn-sm" onClick={() => save("solve")} type="button">
              Save
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

// ── Docs ─────────────────────────────────────────────────────────────────────
function DocsTab({ baseUrl }: { baseUrl: string }) {
  const { copied, copy } = useCopy();
  const full = baseUrl ? DOCS_MD.replace("https://capcha.namansoni.in", baseUrl) : DOCS_MD;
  const quick = baseUrl ? DOCS_SUMMARY_MD.replace("https://capcha.namansoni.in", baseUrl) : DOCS_SUMMARY_MD;
  return (
    <>
      <div className="row between">
        <div>
          <h1>Documentation</h1>
          <p className="muted">Everything a client (or an AI agent) needs to call this API. Paste it together with an API key.</p>
        </div>
        <div className="row">
          <button className="btn" onClick={() => copy("full", full)} type="button">
            {copied === "full" ? "Copied ✓" : "Copy full docs"}
          </button>
          <button className="btn" onClick={() => copy("quick", quick)} type="button">
            {copied === "quick" ? "Copied ✓" : "Copy quick reference"}
          </button>
        </div>
      </div>
      <div className="alert warn">
        Only share an <strong>API key</strong> — never the admin username/password. Keys can be revoked from the API Keys tab.
      </div>
      <div className="docs card">
        <Markdown md={full} />
      </div>
    </>
  );
}

// ── Tasks ────────────────────────────────────────────────────────────────────
function TasksTab() {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<{ tasks: Task[] }>("/api/admin/tasks?limit=100");
      setTasks(data.tasks);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <>
      <div className="row between">
        <div>
          <h1>Tasks</h1>
          <p className="muted">Last 100 tasks across all keys. Inline image/audio payloads are never stored.</p>
        </div>
        <button className="btn btn-sm" onClick={load} type="button">
          Refresh
        </button>
      </div>
      {error && <div className="alert danger">{error}</div>}
      {!tasks ? (
        <p className="muted">Loading…</p>
      ) : tasks.length === 0 ? (
        <p className="muted">No tasks yet. Create a key in the API Keys tab and make your first request from the Docs tab.</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Created</th>
              <th>Type</th>
              <th>Status</th>
              <th>Time</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td className="muted small">{fmtDate(t.created_at)}</td>
                <td className="mono">{t.task_type}</td>
                <td>
                  <span className={`badge ${t.status === "ready" ? "ok" : t.status === "failed" ? "danger" : "warn"}`}>{t.status}</span>
                </td>
                <td className="mono">{fmtTime(t.duration_ms)}</td>
                <td className="small">
                  {t.status === "ready" && t.solution
                    ? short(JSON.stringify(pickPreview(t.solution)), 110)
                    : t.status === "failed"
                      ? <span style={{ color: "var(--danger)" }}>{short(`${t.error_code}: ${t.error}`, 140)}</span>
                      : short(JSON.stringify(t.request), 110)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function pickPreview(s: Record<string, unknown>) {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s)) {
    o[k] = typeof v === "string" && v.length > 60 ? `${v.slice(0, 57)}…` : v;
  }
  return o;
}

// ── Minimal Markdown renderer (React nodes, no innerHTML) ────────────────────
function inline(text: string, keyPrefix: string): ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith("`") && p.endsWith("`")) return <code key={`${keyPrefix}-${i}`}>{p.slice(1, -1)}</code>;
    if (p.startsWith("**") && p.endsWith("**")) return <strong key={`${keyPrefix}-${i}`}>{p.slice(2, -2)}</strong>;
    return <span key={`${keyPrefix}-${i}`}>{p}</span>;
  });
}

function Markdown({ md }: { md: string }) {
  const blocks = useMemo(() => {
    const out: ReactNode[] = [];
    const lines = md.split("\n");
    let i = 0;
    let key = 0;
    let para: string[] = [];
    const flush = () => {
      if (para.length) {
        out.push(<p key={`p${key++}`}>{inline(para.join(" "), `p${key}`)}</p>);
        para = [];
      }
    };
    while (i < lines.length) {
      const line = lines[i];
      if (line.startsWith("```")) {
        flush();
        const lang = line.slice(3).trim();
        const buf: string[] = [];
        i++;
        while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
        i++;
        out.push(
          <pre key={`c${key++}`} data-lang={lang}>
            <code>{buf.join("\n")}</code>
          </pre>
        );
        continue;
      }
      if (/^#{1,3} /.test(line)) {
        flush();
        const level = line.match(/^#+/)![0].length;
        const Tag = level === 1 ? "h1" : level === 2 ? "h2" : "h3";
        const text = line.replace(/^#+ /, "");
        out.push(<Tag key={`h${key++}`}>{inline(text, `h${key}`)}</Tag>);
        i++;
        continue;
      }
      if (/^---+$/.test(line.trim())) {
        flush();
        out.push(<hr key={`hr${key++}`} />);
        i++;
        continue;
      }
      if (line.startsWith("|")) {
        flush();
        const rows: string[][] = [];
        while (i < lines.length && lines[i].startsWith("|")) {
          const r = lines[i];
          if (!/^\|\s*-{2,}/.test(r)) rows.push(r.split("|").slice(1, -1).map((c) => c.trim()));
          i++;
        }
        out.push(
          <table key={`t${key++}`}>
            <thead>
              <tr>{rows[0]?.map((c, ci) => <th key={ci}>{inline(c, `th${ci}`)}</th>)}</tr>
            </thead>
            <tbody>
              {rows.slice(1).map((r, ri) => (
                <tr key={ri}>{r.map((c, ci) => <td key={ci}>{inline(c, `td${ri}-${ci}`)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        );
        continue;
      }
      if (/^\s*[-*] /.test(line)) {
        flush();
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*] /.test(lines[i])) items.push(lines[i++].replace(/^\s*[-*] /, ""));
        out.push(
          <ul key={`ul${key++}`}>
            {items.map((it, idx) => (
              <li key={idx}>{inline(it, `li${idx}`)}</li>
            ))}
          </ul>
        );
        continue;
      }
      if (/^\s*\d+\. /.test(line)) {
        flush();
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\. /.test(lines[i])) items.push(lines[i++].replace(/^\s*\d+\. /, ""));
        out.push(
          <ol key={`ol${key++}`}>
            {items.map((it, idx) => (
              <li key={idx}>{inline(it, `oli${idx}`)}</li>
            ))}
          </ol>
        );
        continue;
      }
      if (!line.trim()) {
        flush();
        i++;
        continue;
      }
      para.push(line);
      i++;
    }
    flush();
    return out;
  }, [md]);

  return <>{blocks}</>;
}
