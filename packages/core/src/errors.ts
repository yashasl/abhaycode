export const ERROR_CODES = {
  invalid_input: 400,
  invalid_repository_url: 400,
  forbidden_origin: 403,
  not_found: 404,
  invalid_status_change: 409,
  diff_mismatch: 409,
  ai_consent_required: 409,
  conflict: 409,
  repository_too_large: 422,
  repository_unavailable: 422,
  scanner_failed: 502,
  ai_failed: 502,
  ai_answer_refused: 422,
  sandbox_failed: 500,
  limit_reached: 422,
  not_configured: 503,
  github_failed: 502,
  github_permission: 403,
  internal_error: 500,
} as const;
export type ErrorCode = keyof typeof ERROR_CODES;

/** An error whose message is safe to show to the user. */
export class AbhayError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "AbhayError";
    this.code = code;
  }

  get httpStatus(): number {
    return ERROR_CODES[this.code];
  }
}

/** The text to show or store for any thrown value. Unknown errors never leak details. */
export function publicErrorMessage(error: unknown): string {
  return error instanceof AbhayError ? error.message : "An unexpected error occurred.";
}
