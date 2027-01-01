import { z } from "zod";
import { ApiError } from "@/lib/errors";
import { resolveBytes, toDataUrl } from "@/lib/images";
import { chatText } from "@/lib/openai";
import { remaining, type Solver, type SolveContext } from "./types";

export const imageToTextSchema = z.object({
  type: z.literal("ImageToTextTask"),
  body: z.string().optional(),
  imageUrl: z.string().optional(),
  caseSensitive: z.boolean().default(true),
  numeric: z.boolean().default(false),
  minLength: z.number().int().positive().optional(),
  maxLength: z.number().int().positive().optional(),
  hint: z.string().optional(),
});

const SYSTEM =
  "You transcribe CAPTCHA images. Reply with ONLY the characters visible in the image — no spaces, no quotes, no explanations, no markdown. Preserve the exact letter case. Ignore strikethrough lines, dots, arcs and other decorative noise. If a character is ambiguous, choose the most plausible reading.";

function clean(raw: string, opts: z.infer<typeof imageToTextSchema>): string {
  let s = raw.trim();
  s = s.replace(/^```[a-z]*\s*|\s*```$/g, "");
  s = s.replace(/^["'`]+|["'`]+$/g, "");
  s = s.replace(/\s+/g, "");
  if (opts.numeric) s = s.replace(/\D/g, "");
  else if (!opts.caseSensitive) s = s.toLowerCase();
  return s;
}

export const imageToTextSolver: Solver<z.infer<typeof imageToTextSchema>> = {
  type: "ImageToTextTask",
  title: "Image → Text (OCR)",
  description: "Distorted-text CAPTCHA images, read by your vision model.",
  needs: "llm",
  schema: imageToTextSchema,
  async solve(task, ctx: SolveContext) {
    const bytes = await resolveBytes({ body: task.body, url: task.imageUrl, kind: "image" });
    const hints: string[] = [];
    if (task.minLength || task.maxLength) hints.push(`Length: ${task.minLength ?? "?"}–${task.maxLength ?? "?"} characters.`);
    if (task.numeric) hints.push("The answer contains digits only.");
    else if (!task.caseSensitive) hints.push("Letter case does not matter.");
    if (task.hint) hints.push(task.hint);

    const text = await chatText({
      provider: ctx.settings.llm,
      messages: [
        { role: "system", content: SYSTEM },
        {
          role: "user",
          content: [
            {
              type: "text",
              text: hints.length ? `Transcribe this CAPTCHA. ${hints.join(" ")}` : "Transcribe this CAPTCHA.",
            },
            { type: "image_url", image_url: { url: toDataUrl(bytes) } },
          ],
        },
      ],
      maxTokens: 512,
      timeoutMs: Math.max(remaining(ctx, 5_000), 5_000),
    });
    const answer = clean(text, task);
    if (!answer) throw new ApiError("ERROR_SOLVER_FAILED", `Vision model returned no usable text (raw: "${text.slice(0, 80)}")`);
    if (task.numeric && !/^\d+$/.test(answer)) {
      throw new ApiError("ERROR_SOLVER_FAILED", `Vision model returned non-numeric text for a numeric CAPTCHA: "${answer}"`);
    }
    return { text: answer };
  },
};
