import { ensureSchema, query } from "./db";
import { decrypt, encrypt } from "./crypto";
import { ApiError } from "./errors";

export type ModelGroup = { baseUrl: string; apiKey: string; model: string };
export type ProxyConfig = { server: string; username: string; password: string };
export type Settings = {
  llm: ModelGroup;
  stt: ModelGroup;
  e2b: { apiKey: string; template: string };
  browser: { proxy: ProxyConfig; userAgent: string; navTimeoutMs: number; waitMs: number };
  solve: { timeoutMs: number; tasksPerHour: number };
};
export type GroupKey = keyof Settings;

export const GROUP_KEYS: GroupKey[] = ["llm", "stt", "e2b", "browser", "solve"];
export const SECRET_FIELDS: Record<GroupKey, string[]> = {
  llm: ["apiKey"],
  stt: ["apiKey"],
  e2b: ["apiKey"],
  browser: ["proxy.password"],
  solve: [],
};

const DEFAULTS: Settings = {
  llm: { baseUrl: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini" },
  stt: { baseUrl: "", apiKey: "", model: "whisper-1" },
  e2b: { apiKey: "", template: "playwright" },
  browser: {
    proxy: { server: "", username: "", password: "" },
    userAgent: "",
    navTimeoutMs: 45_000,
    waitMs: 60_000,
  },
  solve: { timeoutMs: 120_000, tasksPerHour: 120 },
};

function num(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

const ENV_FALLBACK: { [K in GroupKey]: () => Partial<Settings[K]> } = {
  llm: () => ({ baseUrl: process.env.LLM_BASE_URL, apiKey: process.env.LLM_API_KEY, model: process.env.LLM_MODEL }),
  stt: () => ({ baseUrl: process.env.STT_BASE_URL, apiKey: process.env.STT_API_KEY, model: process.env.STT_MODEL }),
  e2b: () => ({ apiKey: process.env.E2B_API_KEY, template: process.env.E2B_TEMPLATE }),
  browser: () => ({}),
  solve: () => ({ timeoutMs: num(process.env.SOLVE_TIMEOUT_MS), tasksPerHour: num(process.env.TASKS_PER_HOUR) }),
};

type RawSettings = Record<GroupKey, Record<string, unknown>>;

async function loadRaw(): Promise<RawSettings> {
  await ensureSchema();
  const rows = await query<{ key: string; value: string }>("SELECT key, value FROM settings");
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const raw = {} as RawSettings;
  for (const g of GROUP_KEYS) {
    const v = byKey.get(g);
    raw[g] = v ? safeParse(decrypt(v)) : {};
  }
  return raw;
}

function safeParse(s: string): Record<string, unknown> {
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function mergeDefined(base: Record<string, unknown>, ...layers: (Record<string, unknown> | undefined)[]): Record<string, unknown> {
  const out = { ...base };
  for (const layer of layers) {
    if (!layer) continue;
    for (const [k, v] of Object.entries(layer)) {
      if (v === undefined || v === null || v === "") continue;
      out[k] = v;
    }
  }
  return out;
}

/** Effective settings = defaults ← env vars ← admin dashboard values. */
export async function getSettings(): Promise<Settings> {
  const raw = await loadRaw();
  const settings = {} as Settings;
  for (const g of GROUP_KEYS) {
    settings[g] = mergeDefined(DEFAULTS[g] as Record<string, unknown>, ENV_FALLBACK[g]() as Record<string, unknown>, raw[g]) as never;
  }
  // Sanity clamps
  settings.solve.timeoutMs = Math.min(Math.max(settings.solve.timeoutMs || 120_000, 5_000), 240_000);
  settings.solve.tasksPerHour = Math.min(Math.max(settings.solve.tasksPerHour || 120, 1), 100_000);
  const b = settings.browser;
  b.proxy = typeof b.proxy === "object" && b.proxy ? b.proxy : { server: "", username: "", password: "" };
  b.navTimeoutMs = Math.min(Math.max(b.navTimeoutMs || 45_000, 10_000), 90_000);
  b.waitMs = Math.min(Math.max(b.waitMs || 60_000, 5_000), 180_000);
  // STT falls back to the LLM endpoint when its own base URL / key are blank.
  if (!settings.stt.baseUrl) settings.stt.baseUrl = settings.llm.baseUrl;
  if (!settings.stt.apiKey) settings.stt.apiKey = settings.llm.apiKey;
  return settings;
}

const VALIDATORS: { [K in GroupKey]: (p: Record<string, unknown>) => Partial<Settings[K]> } = {
  llm: (p) => {
    const o: Partial<ModelGroup> = {};
    if (typeof p.baseUrl === "string") o.baseUrl = p.baseUrl.trim();
    if (typeof p.apiKey === "string") o.apiKey = p.apiKey.trim();
    if (typeof p.model === "string") o.model = p.model.trim();
    return o;
  },
  stt: (p) => {
    const o: Partial<ModelGroup> = {};
    if (typeof p.baseUrl === "string") o.baseUrl = p.baseUrl.trim();
    if (typeof p.apiKey === "string") o.apiKey = p.apiKey.trim();
    if (typeof p.model === "string") o.model = p.model.trim();
    return o;
  },
  e2b: (p) => {
    const o: Partial<Settings["e2b"]> = {};
    if (typeof p.apiKey === "string") o.apiKey = p.apiKey.trim();
    if (typeof p.template === "string") o.template = p.template.trim();
    return o;
  },
  browser: (p) => {
    const o: Partial<Settings["browser"]> = {};
    if (typeof p.proxy === "object" && p.proxy) {
      const q = p.proxy as Record<string, unknown>;
      o.proxy = {
        server: String(q.server ?? "").trim(),
        username: String(q.username ?? "").trim(),
        password: String(q.password ?? ""),
      };
    }
    if (typeof p.userAgent === "string") o.userAgent = p.userAgent.trim();
    for (const k of ["navTimeoutMs", "waitMs"] as const) {
      if (p[k] !== undefined) {
        const n = Number(p[k]);
        const [lo, hi] = k === "navTimeoutMs" ? [10_000, 90_000] : [5_000, 180_000];
        if (!Number.isFinite(n) || n < lo || n > hi)
          throw new ApiError("ERROR_BAD_PARAMETERS", `${k} must be between ${lo} and ${hi}`);
        o[k] = Math.round(n);
      }
    }
    return o;
  },
  solve: (p) => {
    const o: Partial<Settings["solve"]> = {};
    if (p.timeoutMs !== undefined) {
      const n = Number(p.timeoutMs);
      if (!Number.isFinite(n) || n < 5_000 || n > 240_000)
        throw new ApiError("ERROR_BAD_PARAMETERS", "timeoutMs must be between 5000 and 240000");
      o.timeoutMs = Math.round(n);
    }
    if (p.tasksPerHour !== undefined) {
      const n = Number(p.tasksPerHour);
      if (!Number.isFinite(n) || n < 1 || n > 100_000)
        throw new ApiError("ERROR_BAD_PARAMETERS", "tasksPerHour must be between 1 and 100000");
      o.tasksPerHour = Math.round(n);
    }
    return o;
  },
};

/** Patch one group. Keys absent from `patch` are left unchanged; "" clears a field. */
export async function updateSettingsGroup<K extends GroupKey>(group: K, patch: Record<string, unknown>): Promise<void> {
  if (!GROUP_KEYS.includes(group)) throw new ApiError("ERROR_BAD_PARAMETERS", `Unknown settings group "${group}"`);
  const raw = await loadRaw();
  const next = { ...raw[group], ...VALIDATORS[group](patch) };
  // Browser proxy: an empty password in the PATCH means "keep the saved one", because the
  // dashboard can never echo the stored password back into the form.
  if (group === "browser") {
    const np = next as Record<string, unknown>;
    const oldProxy = (raw.browser as Record<string, unknown>)?.proxy as { password?: string } | undefined;
    const newProxy = np.proxy as { server: string; username: string; password: string } | undefined;
    if (newProxy && newProxy.password === "" && oldProxy?.password) newProxy.password = oldProxy.password;
  }
  const now = Date.now();
  await ensureSchema();
  const { getClient } = await import("./db");
  await getClient().execute({
    sql: `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    args: [group, encrypt(JSON.stringify(next)), now],
  });
}

export type MaskedSecret = { set: boolean; source: "db" | "env" | null; last4: string };
export type MaskedSettings = {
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

function maskSecret(dbValue: unknown, envValue: string | undefined): MaskedSecret {
  const db = typeof dbValue === "string" ? dbValue : "";
  if (db) return { set: true, source: "db", last4: db.slice(-4) };
  if (envValue) return { set: true, source: "env", last4: envValue.slice(-4) };
  return { set: false, source: null, last4: "" };
}

export async function getMaskedSettings(): Promise<MaskedSettings> {
  const [raw, eff] = await Promise.all([loadRaw(), getSettings()]);
  return {
    llm: {
      baseUrl: eff.llm.baseUrl,
      model: eff.llm.model,
      apiKey: maskSecret(raw.llm.apiKey, process.env.LLM_API_KEY),
    },
    stt: {
      baseUrl: typeof raw.stt.baseUrl === "string" ? raw.stt.baseUrl : "",
      model: eff.stt.model,
      apiKey: maskSecret(raw.stt.apiKey, process.env.STT_API_KEY),
      inheritsLlm: !(typeof raw.stt.baseUrl === "string" && raw.stt.baseUrl) || !(typeof raw.stt.apiKey === "string" && raw.stt.apiKey),
    },
    e2b: {
      template: eff.e2b.template,
      apiKey: maskSecret(raw.e2b.apiKey, process.env.E2B_API_KEY),
    },
    browser: {
      proxy: {
        server: eff.browser.proxy.server,
        username: eff.browser.proxy.username,
        hasPassword: Boolean(eff.browser.proxy.password),
      },
      userAgent: eff.browser.userAgent,
      navTimeoutMs: eff.browser.navTimeoutMs,
      waitMs: eff.browser.waitMs,
    },
    solve: eff.solve,
  };
}

/** True when a group has everything it needs to actually run. */
export async function readiness(): Promise<Record<"llm" | "stt" | "e2b", boolean>> {
  const s = await getSettings();
  return {
    llm: Boolean(s.llm.baseUrl && s.llm.apiKey && s.llm.model),
    stt: Boolean(s.stt.baseUrl && s.stt.apiKey && s.stt.model),
    e2b: Boolean(s.e2b.apiKey && s.e2b.template),
  };
}
