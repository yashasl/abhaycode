export interface AiRequest {
  system: string;
  user: string;
  signal?: AbortSignal;
}

export interface AiResponse {
  /** Raw text. The platform validates it and never trusts it. */
  text: string;
  /** The model that answered. */
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Set when the model stopped without a usable answer. */
  stopped?: "refusal" | "too_long" | "invalid";
}

/** Everything the platform needs from an AI provider. There is no way to give it tools. */
export interface AiProvider {
  readonly name: string;
  complete(request: AiRequest): Promise<AiResponse>;
}
