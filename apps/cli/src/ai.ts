import { createInterface } from "node:readline/promises";
import { AbhayError, AI_PROVIDER_NAME, type Finding } from "@abhay/core";
import { requireSetting } from "@abhay/core/node";
import { type AiProvider, AnthropicProvider, type GeneratedFix } from "@abhay/ai";
import { plain } from "./print.ts";

export const createProvider = (): AiProvider =>
  new AnthropicProvider({
    apiKey: requireSetting("AI_API_KEY", "for explanations and proposed fixes"),
    model: requireSetting("AI_MODEL", "to choose the AI model"),
  });

export async function ask(question: string, signal: AbortSignal): Promise<string> {
  if (!process.stdin.isTTY) return "";
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return (await terminal.question(question, { signal })).trim();
  } finally {
    terminal.close();
  }
}

export async function confirmSending(count: number, agreed: boolean, signal: AbortSignal): Promise<void> {
  console.error(`
For each of ${count} findings, this sends the following to ${AI_PROVIDER_NAME}:
  - the scanner rule and message
  - the file name, the imports and up to 40 lines of code on each side of the finding
  - the web framework and its version
Likely secrets are removed first, but this cannot be guaranteed. The provider may charge for each request.
`);
  if (agreed) return;
  if (!/^y(es)?$/i.test(await ask("Send this code? [y/N] ", signal))) {
    throw new AbhayError("ai_consent_required", "Nothing was sent. Answer y, or add --send-code, to agree.");
  }
}

export function formatFix(fix: GeneratedFix): string {
  const lines = ["   --- AI-generated text. It can be wrong. ---"];
  const section = (title: string, text: string) => lines.push(`   ${title}: ${text.replace(/\n/g, "\n   ")}`);
  if (fix.explanation) {
    section("What is wrong", fix.explanation.summary);
    section("What could happen", fix.explanation.impact);
    section("What the AI is not sure about", fix.explanation.uncertainty);
  }
  if (fix.proposal) {
    section("Why this change", fix.proposal.reason);
    lines.push("", fix.proposal.diff.replace(/^/gm, "   "), `   Diff hash: ${fix.proposal.diffHash}`);
  } else {
    section("No proposed fix", fix.noFixReason ?? "Unknown reason.");
  }
  const total = (key: "inputTokens" | "outputTokens") => fix.attempts.reduce((sum, attempt) => sum + attempt[key], 0);
  if (fix.attempts.length > 0) lines.push(`   Model ${fix.model}, prompt ${fix.promptVersion}, ${total("inputTokens")} input and ${total("outputTokens")} output tokens`);
  return plain(`${lines.join("\n")}\n`);
}

/** What `abhay review --save` writes and `abhay verify` reads. */
export interface SavedReview {
  commit: string;
  fixes: { finding: Finding; edits: { file: string; find: string; replace: string }[]; diffHash: string }[];
}
