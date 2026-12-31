import { z } from "zod";
import { ApiError } from "@/lib/errors";
import { MIME_EXT, resolveBytes } from "@/lib/images";
import { transcribeAudio } from "@/lib/openai";
import { remaining, type Solver, type SolveContext } from "./types";

export const audioSchema = z.object({
  type: z.literal("AudioToTextTask"),
  body: z.string().optional(),
  audioUrl: z.string().optional(),
  language: z.string().min(2).max(8).default("en"),
  numeric: z.boolean().default(false),
  prompt: z.string().optional(),
});

export const audioSolver: Solver<z.infer<typeof audioSchema>> = {
  type: "AudioToTextTask",
  title: "Audio → Text (speech-to-text)",
  description: "Spoken-character audio CAPTCHAs, transcribed by a Whisper-style model.",
  needs: "stt",
  schema: audioSchema,
  async solve(task, ctx: SolveContext) {
    const audio = await resolveBytes({ body: task.body, url: task.audioUrl, kind: "audio" });
    const text = await transcribeAudio({
      provider: ctx.settings.stt,
      audio,
      filename: `captcha.${MIME_EXT[audio.mime] ?? "bin"}`,
      language: task.language,
      prompt: task.prompt ?? "A short sequence of spoken letters and digits.",
      timeoutMs: Math.max(remaining(ctx, 5_000), 5_000),
    });
    let s = text.replace(/\s+/g, "");
    if (task.numeric) s = s.replace(/\D/g, "");
    if (!s) throw new ApiError("ERROR_SOLVER_FAILED", "Speech-to-text returned an empty transcript");
    return { text: s };
  },
};
