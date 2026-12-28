import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { AbhayError, AI_PROVIDERS } from "@abhay/core";
import { answerSchema } from "./answer.ts";
import type { AiProvider, AiRequest, AiResponse } from "./provider.ts";

const STOPPED: Partial<Record<string, AiResponse["stopped"]>> = {
  refusal: "refusal",
  max_tokens: "too_long",
  model_context_window_exceeded: "too_long",
};

export class AnthropicProvider implements AiProvider {
  readonly name = AI_PROVIDERS.anthropic.name;
  readonly #client: Anthropic;
  readonly #model: string;

  constructor(options: { apiKey: string; model: string; fetch?: typeof globalThis.fetch }) {
    this.#model = options.model;
    this.#client = new Anthropic({
      apiKey: options.apiKey,
      // Settings from the environment must not redirect source code elsewhere.
      baseURL: "https://api.anthropic.com",
      logLevel: "off",
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async complete({ system, user, signal, schema = answerSchema }: AiRequest): Promise<AiResponse> {
    try {
      const message = await this.#client.messages.create(
        {
          model: this.#model,
          max_tokens: 16_000,
          system,
          messages: [{ role: "user", content: user }],
          output_config: { format: zodOutputFormat(schema) },
        },
        { signal },
      );
      const stopped = message.stop_reason === "end_turn" ? undefined : (STOPPED[message.stop_reason ?? ""] ?? "invalid");
      return {
        text: message.content.findLast((block) => block.type === "text")?.text ?? "",
        model: message.model,
        inputTokens: message.usage.input_tokens + (message.usage.cache_creation_input_tokens ?? 0) + (message.usage.cache_read_input_tokens ?? 0),
        outputTokens: message.usage.output_tokens,
        ...(stopped ? { stopped } : {}),
      };
    } catch (error) {
      throw new AbhayError("ai_failed", describe(error, this.#model), { cause: error });
    }
  }
}

function describe(error: unknown, model: string): string {
  if (error instanceof Anthropic.APIUserAbortError) return "The AI request was cancelled.";
  if (error instanceof Anthropic.AuthenticationError) return "The AI provider did not accept AI_API_KEY. Check the key in .env.";
  if (error instanceof Anthropic.PermissionDeniedError) return "This AI_API_KEY may not use the chosen model.";
  if (error instanceof Anthropic.NotFoundError) return `The AI provider does not know the model "${model}". Check AI_MODEL in .env.`;
  if (error instanceof Anthropic.RateLimitError) return "The AI provider is limiting requests. Wait a minute and try again.";
  if (error instanceof Anthropic.BadRequestError) return "The AI provider refused the request. Check that the account has credit and that AI_MODEL supports structured outputs.";
  if (error instanceof Anthropic.APIConnectionError) return "The AI provider could not be reached. Check the internet connection.";
  return "The AI provider returned an error. Try again later.";
}
