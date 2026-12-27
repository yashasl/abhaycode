import { aiProviderFor } from "@abhay/core";
import { requireSetting } from "@abhay/core/node";
import { AnthropicProvider } from "./anthropic.ts";
import { GeminiProvider } from "./gemini.ts";
import type { AiProvider } from "./provider.ts";

/** Creates the AI provider from .env. The name of the model decides which company is used. */
export function providerFromSettings(): AiProvider {
  const options = {
    apiKey: requireSetting("AI_API_KEY", "for explanations and proposed fixes"),
    model: requireSetting("AI_MODEL", "to choose the AI model"),
  };
  return aiProviderFor(options.model).id === "gemini" ? new GeminiProvider(options) : new AnthropicProvider(options);
}
