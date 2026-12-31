import { ApiError } from "./errors";

export type Bytes = { buffer: Buffer; mime: string };

const MAX_BYTES = 6 * 1024 * 1024;

/** Detects common image/audio containers from magic bytes. */
export function sniffMime(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.toString("ascii", 0, 3) === "GIF") return "image/gif";
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  if (b.toString("ascii", 0, 2) === "BM") return "image/bmp";
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WAVE") return "audio/wav";
  if (b.toString("ascii", 0, 4) === "OggS") return "audio/ogg";
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return "audio/mpeg";
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return "audio/mpeg";
  if (b.toString("ascii", 4, 8) === "ftyp") return "audio/mp4";
  return null;
}

export const MIME_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
};

function decodeBody(body: string): Bytes {
  const trimmed = body.trim();
  const dataUrl = /^data:([\w.+-]+\/[\w.+-]+);base64,(.*)$/s.exec(trimmed);
  if (dataUrl) {
    const buffer = Buffer.from(dataUrl[2], "base64");
    if (!buffer.length) throw new ApiError("ERROR_BAD_PARAMETERS", "body contains empty base64 data");
    return { buffer, mime: dataUrl[1] };
  }
  const buffer = Buffer.from(trimmed, "base64");
  if (!buffer.length) throw new ApiError("ERROR_BAD_PARAMETERS", "body is not valid base64");
  const mime = sniffMime(buffer);
  if (!mime) throw new ApiError("ERROR_BAD_PARAMETERS", "Could not detect the file type of body (expected PNG/JPEG/GIF/WebP or WAV/MP3/OGG/M4A)");
  return { buffer, mime };
}

function assertPublicHttp(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new ApiError("ERROR_BAD_PARAMETERS", `"${url}" is not a valid URL`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new ApiError("ERROR_BAD_PARAMETERS", "Only http(s) URLs are allowed");
  }
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const privatePattern =
    /^(localhost|.*\.localhost|.*\.local|0\.0\.0\.0|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|::1|fc00:.*|fd00:.*|fe80:.*)$/;
  if (privatePattern.test(h)) throw new ApiError("ERROR_BAD_PARAMETERS", "URLs pointing at private/local addresses are not allowed");
}

async function fetchUrl(url: string, kind: "image" | "audio"): Promise<Bytes> {
  assertPublicHttp(url);
  let res: Response;
  try {
    res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new ApiError("ERROR_BAD_PARAMETERS", `Could not download ${kind} from URL: ${(e as Error).message}`);
  }
  if (!res.ok) throw new ApiError("ERROR_BAD_PARAMETERS", `Could not download ${kind} from URL: HTTP ${res.status}`);
  const declared = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length > MAX_BYTES) throw new ApiError("ERROR_BAD_PARAMETERS", `${kind} exceeds the ${MAX_BYTES / 1024 / 1024} MB limit`);
  const sniffed = sniffMime(buffer);
  const mime = sniffed || (declared.includes("/") ? declared : "");
  const wantsImage = kind === "image" ? mime.startsWith("image/") : mime.startsWith("audio/");
  if (!mime || !wantsImage) {
    throw new ApiError("ERROR_BAD_PARAMETERS", `URL did not return a recognizable ${kind} (got "${mime || "unknown"}")`);
  }
  return { buffer, mime };
}

/** Accepts inline base64 / data-URL bodies or public http(s) URLs. */
export async function resolveBytes(opts: { body?: string; url?: string; kind: "image" | "audio" }): Promise<Bytes> {
  const { body, url, kind } = opts;
  if (body && body.trim()) return decodeBody(body);
  if (url && url.trim()) return fetchUrl(url.trim(), kind);
  throw new ApiError("ERROR_BAD_PARAMETERS", `Provide either a base64 "${kind === "image" ? "body" : "body"}" or a "${kind}Url"`);
}

export function toDataUrl(bytes: Bytes): string {
  return `data:${bytes.mime};base64,${bytes.buffer.toString("base64")}`;
}
