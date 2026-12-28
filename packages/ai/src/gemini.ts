import { AbhayError, AI_PROVIDERS } from "@abhay/core";
import { z } from "zod";
import { answerSchema } from "./answer.ts";
import type { AiProvider, AiRequest, AiResponse } from "./provider.ts";

const ADDRESS = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 5 * 60_000;
const RETRY_AFTER_MS = [1000, 4000];
const REFUSED = ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"];

const count = z.number().int().nonnegative().default(0);
const responseSchema = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).default([]) }).optional(),
      }),
    )
    .default([]),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z.object({ promptTokenCount: count, candidatesTokenCount: count, thoughtsTokenCount: count }).optional(),
  modelVersion: z.string().optional(),
});
const errorSchema = z.object({ error: z.object({ details: z.array(z.object({ reason: z.string().optional() })).default([]) }) });

function stopReason(finishReason: string | undefined, blocked: boolean): AiResponse["stopped"] {
  if (blocked || REFUSED.includes(finishReason ?? "")) return "refusal";
  if (finishReason === "MAX_TOKENS") return "too_long";
  return finishReason === "STOP" ? undefined : "invalid";
}

export class GeminiProvider implements AiProvider {
  readonly name = AI_PROVIDERS.gemini.name;
  readonly #apiKey: string;
  readonly #model: string;
  readonly #fetch: typeof globalThis.fetch;
  readonly #retryAfterMs: readonly number[];

  constructor(options: { apiKey: string; model: string; fetch?: typeof globalThis.fetch; retryAfterMs?: readonly number[] }) {
    this.#apiKey = options.apiKey;
    this.#model = options.model;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#retryAfterMs = options.retryAfterMs ?? RETRY_AFTER_MS;
  }

  async complete({ system, user, signal, schema: answer = answerSchema }: AiRequest): Promise<AiResponse> {
    const { $schema: _version, ...schema } = z.toJSONSchema(answer);
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      // The limit includes the tokens that the model uses to think.
      generationConfig: { maxOutputTokens: 32_000, responseFormat: { text: { mimeType: "APPLICATION_JSON", schema } } },
      // Asks Google not to keep this request in the logs of the account.
      store: false,
    });

    const response = await this.#send(body, signal);
    const parsed = responseSchema.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) throw new AbhayError("ai_failed", "The AI provider returned an answer that could not be read. Try again later.");
    const { candidates, promptFeedback, usageMetadata, modelVersion } = parsed.data;
    const stopped = stopReason(candidates[0]?.finishReason, Boolean(promptFeedback?.blockReason));
    return {
      text: (candidates[0]?.content?.parts ?? []).filter((part) => !part.thought).map((part) => part.text ?? "").join(""),
      model: modelVersion ?? this.#model,
      inputTokens: usageMetadata?.promptTokenCount ?? 0,
      outputTokens: (usageMetadata?.candidatesTokenCount ?? 0) + (usageMetadata?.thoughtsTokenCount ?? 0),
      ...(stopped ? { stopped } : {}),
    };
  }

  async #send(body: string, signal: AbortSignal | undefined): Promise<Response> {
    const limit = AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), ...(signal ? [signal] : [])]);
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await this.#fetch(`${ADDRESS}/${encodeURIComponent(this.#model)}:generateContent`, {
          method: "POST",
          // The key is in a header, so it is never part of an address. A redirect must not carry code elsewhere.
          headers: { "content-type": "application/json", "x-goog-api-key": this.#apiKey },
          redirect: "error",
          body,
          signal: limit,
        });
      } catch (error) {
        const message = signal?.aborted ? "The AI request was cancelled." : limit.aborted ? "The AI provider took too long to answer. Try again later." : "The AI provider could not be reached. Check the internet connection.";
        throw new AbhayError("ai_failed", message, { cause: error });
      }
      if (response.ok) return response;
      const wait = this.#retryAfterMs[attempt];
      if (response.status < 500 || wait === undefined) throw new AbhayError("ai_failed", await describe(response, this.#model));
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** Explains the status. The text of the provider is not shown, because it can repeat parts of the request. */
async function describe(response: Response, model: string): Promise<string> {
  const parsed = errorSchema.safeParse(await response.json().catch(() => undefined));
  const badKey = parsed.success && parsed.data.error.details.some((detail) => detail.reason === "API_KEY_INVALID");
  if (badKey || response.status === 401) return "The AI provider did not accept AI_API_KEY. Check the key in .env.";
  if (response.status === 403) return "This AI_API_KEY may not use the chosen model.";
  if (response.status === 404) return `The AI provider does not know the model "${model}". Check AI_MODEL in .env.`;
  if (response.status === 429) return "The limit of the AI provider is reached. Wait a minute and try again. A free key also has a limit for each day.";
  if (response.status === 503) return "The AI model is overloaded at the moment. Try again later, or choose another model with AI_MODEL in .env.";
  if (response.status === 400) return "The AI provider refused the request. Check that AI_MODEL supports structured output and that Gemini is available in your country.";
  return "The AI provider returned an error. Try again later.";
}
