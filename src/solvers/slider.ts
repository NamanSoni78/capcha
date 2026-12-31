import { z } from "zod";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import { ApiError } from "@/lib/errors";
import { resolveBytes, type Bytes } from "@/lib/images";
import type { Solver } from "./types";

export const sliderSchema = z.object({
  type: z.literal("SliderTask"),
  body: z.string().optional(),
  imageUrl: z.string().optional(),
  piece: z.string().optional(),
  /** Vertical offset of the slider piece, if known. Speeds up matching. */
  pieceY: z.number().int().min(0).optional(),
});

type Gray = { w: number; h: number; data: Float32Array };
type Decoded = { gray: Gray; alpha: Uint8Array };

function toGray(bytes: Bytes): Decoded {
  if (bytes.mime === "image/png" || bytes.buffer[0] === 0x89) {
    const png = PNG.sync.read(bytes.buffer);
    const g = new Float32Array(png.width * png.height);
    const a = new Uint8Array(png.width * png.height);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) {
      g[i] = 0.299 * png.data[p] + 0.587 * png.data[p + 1] + 0.114 * png.data[p + 2];
      a[i] = png.data[p + 3];
    }
    return { gray: { w: png.width, h: png.height, data: g }, alpha: a };
  }
  if (bytes.mime === "image/jpeg" || bytes.buffer[0] === 0xff) {
    const img = jpeg.decode(bytes.buffer, { useTArray: true, formatAsRGBA: false, maxMemoryUsageInMB: 128 });
    const g = new Float32Array(img.width * img.height);
    for (let i = 0, p = 0; i < g.length; i++, p += 3) {
      g[i] = 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2];
    }
    return { gray: { w: img.width, h: img.height, data: g }, alpha: new Uint8Array(g.length).fill(255) };
  }
  throw new ApiError("ERROR_BAD_PARAMETERS", "Slider images must be PNG or JPEG");
}

/** Horizontal gradient magnitude (Sobel-ish, cheap). */
function gradX(img: Gray): Float32Array {
  const out = new Float32Array(img.w * img.h);
  for (let y = 1; y < img.h - 1; y++) {
    for (let x = 1; x < img.w - 1; x++) {
      const i = y * img.w + x;
      out[i] =
        Math.abs(img.data[i + 1] - img.data[i - 1]) +
        0.5 * Math.abs(img.data[i + 1 - img.w] - img.data[i - 1 - img.w]) +
        0.5 * Math.abs(img.data[i + 1 + img.w] - img.data[i - 1 + img.w]);
    }
  }
  return out;
}

/** Gradient magnitude over the whole image. */
function gradMag(img: Gray): Float32Array {
  const out = new Float32Array(img.w * img.h);
  for (let y = 1; y < img.h - 1; y++) {
    for (let x = 1; x < img.w - 1; x++) {
      const i = y * img.w + x;
      const gx = img.data[i + 1] - img.data[i - 1];
      const gy = img.data[i + img.w] - img.data[i - img.w];
      out[i] = Math.sqrt(gx * gx + gy * gy);
    }
  }
  return out;
}

/**
 * Slides the piece's *outline* across the background and returns the position where the
 * background has the strongest edges in exactly that shape. Works for flat gaps, shadowed
 * gaps and jigsaw-shaped pieces alike, because the gap always has the piece's silhouette.
 */
function matchPiece(bg: Gray, pw: number, ph: number, alpha: Uint8Array, pieceY?: number) {
  const bgG = gradMag(bg);
  // Treat everything outside the piece image as transparent, so a piece that fills its
  // whole image still has an outline (its border).
  const A = (x: number, y: number) => (x < 0 || y < 0 || x >= pw || y >= ph ? 0 : alpha[y * pw + x]);
  const pts: number[] = [];
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      if (A(x, y) > 128 && (A(x - 1, y) < 128 || A(x + 1, y) < 128 || A(x, y - 1) < 128 || A(x, y + 1) < 128)) {
        pts.push(y * pw + x);
      }
    }
  }
  if (pts.length < 20) throw new ApiError("ERROR_BAD_PARAMETERS", "Slider piece has too few opaque pixels (needs a transparent PNG with a visible shape)");

  const xMax = bg.w - pw;
  const yMin = pieceY != null ? Math.min(Math.max(pieceY, 0), bg.h - ph) : 0;
  const yMax = pieceY != null ? yMin : bg.h - ph;
  let best = { x: 0, y: yMin, score: -1 };
  let second = -1;
  for (let oy = yMin; oy <= yMax; oy++) {
    for (let ox = 0; ox <= xMax; ox++) {
      let sum = 0;
      for (let k = 0; k < pts.length; k++) {
        const i = pts[k];
        sum += bgG[(oy + ((i / pw) | 0)) * bg.w + (ox + (i % pw))];
      }
      const score = sum / pts.length;
      if (score > best.score) {
        second = best.score;
        best = { x: ox, y: oy, score };
      } else if (score > second) {
        second = score;
      }
    }
  }
  // Ratio between the best and the runner-up position indicates how unambiguous the match is.
  const confidence = second > 0 ? (best.score / second > 1.25 ? "high" : best.score / second > 1.08 ? "medium" : "low") : "high";
  return { ...best, method: "piece" as const, confidence: confidence as "high" | "medium" | "low" };
}

/**
 * No piece image: locate the gap from its two vertical outlines. A gap is a rectangle whose
 * left and right borders produce strong vertical edges in many rows, with rows in between
 * that are nearly flat (low horizontal gradient). Full-column statistics are useless here
 * because the gap usually covers only part of the column height.
 */
function findGap(bg: Gray) {
  const g = gradX(bg);
  const edge = new Float32Array(bg.w);
  for (let x = 1; x < bg.w - 1; x++) {
    let s = 0;
    for (let y = 1; y < bg.h - 1; y++) s += g[y * bg.w + x];
    edge[x] = s;
  }
  const sortedEdge = Array.from(edge).sort((a, b) => a - b);
  const medEdge = sortedEdge[sortedEdge.length >> 1] || 1;
  const isHigh = (x: number) => x > bg.w * 0.05 && x < bg.w * 0.95 && edge[x] > medEdge * 1.25;

  // Group consecutive high columns into runs; each run is one vertical outline.
  const runs: { first: number; last: number; peak: number }[] = [];
  for (let x = 1; x < bg.w - 1; x++) {
    if (!isHigh(x)) continue;
    const r = runs[runs.length - 1];
    if (r && r.last === x - 1) {
      r.last = x;
      if (edge[x] > edge[r.peak]) r.peak = x;
    } else runs.push({ first: x, last: x, peak: x });
  }

  // A row is "flat" between two outlines when its mean horizontal gradient there is tiny.
  const flatThreshold = 0.15 * (medEdge / bg.h);
  const flatRowsBetween = (a: number, b: number) => {
    let rows = 0;
    for (let y = 1; y < bg.h - 1; y++) {
      let s = 0;
      for (let x = a; x <= b; x++) s += g[y * bg.w + x];
      if (s / Math.max(1, b - a + 1) < flatThreshold) rows += 1;
    }
    return rows;
  };

  let best: { start: number; end: number; score: number; flatRows: number } | null = null;
  for (const L of runs) {
    for (const R of runs) {
      if (R.first <= L.last) continue;
      const start = L.last + 1; // first column after the left outline
      const end = R.first - 1; //  last column before the right outline
      const width = end - start + 1;
      if (width < 30 || width > 110) continue;
      const flatRows = flatRowsBetween(start + 1, end - 1);
      if (flatRows < 30) continue;
      const score = edge[L.peak] + edge[R.peak] + flatRows * medEdge * 0.01;
      if (!best || score > best.score) best = { start, end, score, flatRows };
    }
  }
  if (best) {
    return { x: best.start, w: best.end - best.start + 1, score: best.score, method: "gap" as const, confidence: best.flatRows > 60 ? "high" : "medium" as const };
  }
  // Fallback: single strongest edge column.
  let strongest = 1;
  for (let x = 1; x < bg.w - 1; x++) if (edge[x] > edge[strongest]) strongest = x;
  return { x: strongest, w: 0, score: edge[strongest], method: "gap" as const, confidence: "low" as const };
}

export const sliderSolver: Solver<z.infer<typeof sliderSchema>> = {
  type: "SliderTask",
  title: "Slider puzzle (gap position)",
  description: "Finds the x-offset for the slider piece. Pure computer vision, no model needed.",
  needs: "none",
  schema: sliderSchema,
  async solve(task) {
    const bg = toGray(await resolveBytes({ body: task.body, url: task.imageUrl, kind: "image" })).gray;
    if (task.piece && task.piece.trim()) {
      const piece = toGray(await resolveBytes({ body: task.piece, kind: "image" }));
      const r = matchPiece(bg, piece.gray.w, piece.gray.h, piece.alpha, task.pieceY);
      return { x: r.x, y: r.y, method: r.method, confidence: r.confidence, score: Number(r.score.toFixed(3)), backgroundWidth: bg.w };
    }
    const r = findGap(bg);
    return { x: r.x, gapWidth: r.w || undefined, method: r.method, confidence: r.confidence, backgroundWidth: bg.w };
  },
};
