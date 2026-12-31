import { z } from "zod";
import { ApiError } from "@/lib/errors";
import { resolveBytes, toDataUrl } from "@/lib/images";
import { chatText, extractJson } from "@/lib/openai";
import { remaining, type Solver, type SolveContext } from "./types";

export const gridSelectSchema = z.object({
  type: z.literal("GridSelectTask"),
  body: z.string().optional(),
  imageUrl: z.string().optional(),
  prompt: z.string().min(1),
  rows: z.number().int().min(1).max(6).default(3),
  cols: z.number().int().min(1).max(6).default(3),
});

const SYSTEM =
  "You identify tiles in CAPTCHA grid images. The image is a grid of tiles indexed in row-major order: " +
  "index 0 is the top-left tile, indices increase left→right then wrap to the next row. " +
  "Given a target description, decide which tiles contain the target object (include tiles where it appears partially). " +
  'Respond with JSON only, in the form {"tiles":[...]} containing the integer indices of matching tiles. Use an empty list if none match.';

export const gridSelectSolver: Solver<z.infer<typeof gridSelectSchema>> = {
  type: "GridSelectTask",
  title: "Grid tile selection",
  description: "\"Select every tile with a …\" puzzles — returns matching tile indices.",
  needs: "llm",
  schema: gridSelectSchema,
  async solve(task, ctx: SolveContext) {
    const bytes = await resolveBytes({ body: task.body, url: task.imageUrl, kind: "image" });
    const n = task.rows * task.cols;
    const raw = await chatText({
      provider: ctx.settings.llm,
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: `Grid size: ${task.rows} rows × ${task.cols} cols (indices 0–${n - 1}). Target: ${task.prompt}`,
            },
            { type: "image_url", image_url: { url: toDataUrl(bytes), detail: "high" } },
          ],
        },
      ],
      maxTokens: 128,
      timeoutMs: Math.max(remaining(ctx, 5_000), 5_000),
    });
    const parsed = extractJson(raw) as { tiles?: unknown };
    const tiles = Array.isArray(parsed?.tiles) ? parsed!.tiles : null;
    if (!tiles) throw new ApiError("ERROR_SOLVER_FAILED", "Model reply did not contain a \"tiles\" array");
    const ints = [...new Set(tiles.map((t) => Number(t)).filter((t) => Number.isInteger(t) && t >= 0 && t < n))].sort((a, b) => a - b);
    return { tiles: ints, rows: task.rows, cols: task.cols };
  },
};
