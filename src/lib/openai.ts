import { ApiError } from "./errors";

export type ChatMessage =
  | { role: "system" | "user" | "assistant"; content: string }
  | {
      role: "user";
      content: Array<
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string; detail?: "low" | "high" | "auto" } }
      >;
    };

type Provider = { baseUrl: string; apiKey: string; model: string };

function endpoint(base: string, path: string): string {
  return base.replace(/\/+$/, "") + path;
}

async function handleUpstream(res: Response, what: string): Promise<string> {
  const text = await res.text();
  if (!res.ok) {
    let detail = text;
    try {
      const j = JSON.parse(text);
      detail = j?.error?.message || j?.message || text;
    } catch {
      /* keep raw text */
    }
    throw new ApiError("ERROR_UPSTREAM", `${what} failed: HTTP ${res.status} — ${String(detail).slice(0, 300)}`);
  }
  return text;
}

/** Minimal OpenAI-compatible chat client (no SDK, works with any provider). */
export async function chatText(opts: {
  provider: Provider;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  timeoutMs: number;
  jsonMode?: boolean;
}): Promise<string> {
  const { provider } = opts;
  if (!provider.baseUrl || !provider.apiKey || !provider.model) {
    throw new ApiError("ERROR_NOT_CONFIGURED", "Vision model is not configured. Set baseUrl, apiKey and model in the admin dashboard (Settings → Vision model).");
  }
  const body: Record<string, unknown> = {
    model: provider.model,
    messages: opts.messages,
    max_tokens: opts.maxTokens ?? 512,
    temperature: opts.temperature ?? 0,
  };
  if (opts.jsonMode) body.response_format = { type: "json_object" };

  let res: Response;
  try {
    res = await fetch(endpoint(provider.baseUrl, "/chat/completions"), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${provider.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (e) {
    const msg = (e as Error).message || String(e);
    throw new ApiError("ERROR_UPSTREAM", `Vision model request failed: ${msg}`);
  }
  const raw = await handleUpstream(res, "Vision model");
  try {
    const j = JSON.parse(raw);
    const msg = j?.choices?.[0]?.message;
    const finish = j?.choices?.[0]?.finish_reason;
    let content = msg?.content;
    // Some providers return an array of content parts.
    if (Array.isArray(content)) content = content.map((p: { text?: string }) => p?.text ?? "").join("");
    if (typeof content !== "string") content = "";
    if (content.trim()) return content;
    // Empty visible content. Reasoning-style models sometimes leave the answer in the
    // reasoning channel, or burn the whole max_tokens budget before writing anything.
    const reasoning =
      typeof msg?.reasoning_content === "string"
        ? msg.reasoning_content
        : typeof msg?.reasoning === "string"
          ? msg.reasoning
          : "";
    if (reasoning.trim()) {
      const tail = reasoning.trim().split("\n").filter(Boolean).pop() ?? "";
      if (tail.trim()) return tail;
    }
    if (finish === "length") {
      throw new ApiError(
        "ERROR_UPSTREAM",
        `The model used all ${opts.maxTokens ?? 512} max_tokens before producing any visible answer (typical for reasoning models). Raise the token budget or use a non-reasoning model.`
      );
    }
    throw new ApiError("ERROR_UPSTREAM", "The model returned an empty answer with no reasoning output. Try a different vision model.");
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError("ERROR_UPSTREAM", `Vision model returned an unexpected response: ${(e as Error).message}`);
  }
}

/** OpenAI-compatible /audio/transcriptions (Whisper-style multipart upload). */
export async function transcribeAudio(opts: {
  provider: Provider;
  audio: { buffer: Buffer; mime: string };
  filename: string;
  language?: string;
  prompt?: string;
  timeoutMs: number;
}): Promise<string> {
  const { provider } = opts;
  if (!provider.baseUrl || !provider.apiKey || !provider.model) {
    throw new ApiError("ERROR_NOT_CONFIGURED", "Speech-to-text model is not configured. Set it in the admin dashboard (Settings → Speech-to-text).");
  }
  const form = new FormData();
  form.append("file", new Blob([opts.audio.buffer as BlobPart], { type: opts.audio.mime }), opts.filename);
  form.append("model", provider.model);
  if (opts.language) form.append("language", opts.language);
  if (opts.prompt) form.append("prompt", opts.prompt);
  form.append("response_format", "json");

  let res: Response;
  try {
    res = await fetch(endpoint(provider.baseUrl, "/audio/transcriptions"), {
      method: "POST",
      headers: { authorization: `Bearer ${provider.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(opts.timeoutMs),
    });
  } catch (e) {
    throw new ApiError("ERROR_UPSTREAM", `Speech-to-text request failed: ${(e as Error).message}`);
  }
  const raw = await handleUpstream(res, "Speech-to-text");
  try {
    const j = JSON.parse(raw);
    if (typeof j?.text === "string") return j.text;
    throw new Error("no text in response");
  } catch (e) {
    throw new ApiError("ERROR_UPSTREAM", `Speech-to-text returned an unexpected response: ${(e as Error).message}`);
  }
}

/** Pulls the first balanced JSON object out of a model reply. */
export function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  if (start < 0) throw new ApiError("ERROR_SOLVER_FAILED", "Model did not return JSON");
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          break;
        }
      }
    }
  }
  throw new ApiError("ERROR_SOLVER_FAILED", "Model returned malformed JSON");
}
