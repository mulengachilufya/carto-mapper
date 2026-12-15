/**
 * One call to the AI designer. Structured output (validated against the zod schema),
 * adaptive thinking, the system prompt cached across calls, and a server-side
 * fallback model if the first one declines. Every failure throws; the caller decides
 * what the customer sees instead.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import { SYSTEM_PROMPT } from "./prompt";

export const DESIGN_MODEL = "claude-opus-5-5";
// If the designer's safety classifiers decline a brief, the API re-runs it on this model.
const FALLBACK_MODEL = "claude-opus-4-8";
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export function hasDesigner(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

/** The effort the designer works at: CARTOMAPPER_DESIGN_EFFORT, else medium. */
export function designEffort(): Effort {
  const e = process.env.CARTOMAPPER_DESIGN_EFFORT;
  return e === "low" || e === "medium" || e === "high" || e === "xhigh" || e === "max" ? e : "medium";
}

export class DesignerError extends Error {
  constructor(message: string, readonly reason: "declined" | "timeout" | "invalid" | "unavailable") {
    super(message);
  }
}

export interface DesignerImage {
  data: Buffer;
  mediaType: "image/jpeg" | "image/png";
}

export async function askDesigner<T extends z.ZodType>(
  schema: T,
  text: string,
  opts: { timeoutMs: number; effort: Effort; maxTokens?: number; image?: DesignerImage; signal?: AbortSignal },
): Promise<{ value: z.infer<T>; model: string }> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: Math.max(5_000, opts.timeoutMs), maxRetries: 0 });
  const content: Anthropic.Beta.Messages.BetaContentBlockParam[] = [];
  if (opts.image) content.push({ type: "image", source: { type: "base64", media_type: opts.image.mediaType, data: opts.image.data.toString("base64") } });
  content.push({ type: "text", text });
  let response;
  try {
    response = await client.beta.messages.parse({
      model: DESIGN_MODEL,
      max_tokens: opts.maxTokens ?? 24_000,
      betas: [FALLBACK_BETA],
      fallbacks: [{ model: FALLBACK_MODEL }],
      thinking: { type: "adaptive" },
      output_config: { effort: opts.effort, format: betaZodOutputFormat(schema) },
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content }],
    }, { signal: opts.signal });
  } catch (err) {
    console.error("designer call failed:", err instanceof Error ? `${err.name}: ${err.message}` : err);
    if (err instanceof Anthropic.APIConnectionTimeoutError) throw new DesignerError("the designer ran out of time", "timeout");
    if (err instanceof Anthropic.APIError && (err.status === 429 || err.status === 529)) throw new DesignerError("the designer is busy right now", "unavailable");
    throw new DesignerError("the designer couldn't be reached", "unavailable");
  }
  if (response.stop_reason === "refusal") throw new DesignerError("the designer declined this brief", "declined");
  if (response.stop_reason === "max_tokens") throw new DesignerError("the design was cut off", "invalid");
  const value = response.parsed_output;
  if (!value) throw new DesignerError("no design came back", "invalid");
  return { value, model: response.model };
}
