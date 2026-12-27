import { AbhayError, type Edit, type Finding, showHiddenCharacters } from "@abhay/core";
import { readProjectFile } from "@abhay/core/node";
import { type Answer, answerSchema, cleanExplanation } from "./answer.ts";
import { createFixDiff, type FixDiff } from "./edits.ts";
import { findNewNameProblems } from "./names.ts";
import { buildUserPrompt, languageOf, PROMPT_VERSION, type PromptInput, systemPrompt } from "./prompt.ts";
import type { AiProvider } from "./provider.ts";
import { isSecretFile, Redactor } from "./redact.ts";

const MAX_ATTEMPTS = 3;
const MAX_CODE_CHARS = 24_000;
const CONTEXT_LINES = 40;

export type FindingInput = Pick<Finding, "rule" | "title" | "message" | "severity" | "file" | "startLine" | "endLine">;

export interface AiAttempt {
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Why the answer was refused, if it was. */
  problem?: string;
}

export interface GeneratedFix {
  promptVersion: string;
  model: string;
  attempts: AiAttempt[];
  explanation?: Pick<Answer, "summary" | "impact" | "uncertainty">;
  proposal?: FixDiff & { edits: Edit[]; reason: string };
  /** Why there is no proposal. */
  noFixReason?: string;
}

export interface GenerateOptions {
  root: string;
  finding: FindingInput;
  provider: AiProvider;
  revision?: { feedback: string; previousEdits: readonly Edit[] };
  signal?: AbortSignal;
  /** Called after every request, so token use is recorded even when a later step fails. */
  onAttempt?: (attempt: AiAttempt) => Promise<void> | void;
}

export async function generateFix(options: GenerateOptions): Promise<GeneratedFix> {
  const { root, finding, provider, signal } = options;
  const redactor = new Redactor();
  let context: Awaited<ReturnType<typeof collectContext>>;
  try {
    context = await collectContext(root, finding, redactor);
  } catch (error) {
    if (!(error instanceof AbhayError)) throw error;
    // Nothing was sent.
    return { promptVersion: PROMPT_VERSION, model: "", attempts: [], noFixReason: error.message };
  }
  const clean = (text: string) => redactor.redact(text).text;
  const revision = options.revision && {
    feedback: clean(options.revision.feedback),
    previousEdits: options.revision.previousEdits.map((edit) => ({ file: edit.file, find: clean(edit.find), replace: clean(edit.replace) })),
  };

  const attempts: AiAttempt[] = [];
  const refusals: string[] = [];
  let explanation: GeneratedFix["explanation"];
  let model = "";
  const result = (extra: Partial<GeneratedFix>): GeneratedFix => ({
    promptVersion: PROMPT_VERSION,
    model,
    attempts,
    ...(explanation ? { explanation } : {}),
    ...extra,
  });

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const response = await provider.complete({
      system: systemPrompt(languageOf(finding.file)),
      user: buildUserPrompt({ finding, ...context, ...(revision ? { revision } : {}), refusals }),
      ...(signal ? { signal } : {}),
    });
    model = response.model;
    const record: AiAttempt = { model, inputTokens: response.inputTokens, outputTokens: response.outputTokens };
    attempts.push(record);

    try {
      if (response.stopped === "refusal") {
        record.problem = "The AI declined to answer.";
        // Asking again would not help.
        return result({ noFixReason: record.problem });
      }
      if (response.stopped) throw new AbhayError("ai_answer_refused", "The answer was cut off or incomplete.");
      const answer = parseAnswer(response.text);
      explanation = cleanExplanation({ summary: answer.summary, impact: answer.impact, uncertainty: answer.uncertainty });
      if (answer.edits.length === 0) return result({ noFixReason: "The AI could not propose a fix that it considers correct." });

      const edits = answer.edits.map((edit) => {
        if (Redactor.hasPlaceholder(edit.replace)) {
          throw new AbhayError("ai_answer_refused", "The new code contains a placeholder for a removed secret.");
        }
        return { ...edit, find: redactor.restore(edit.find) };
      });
      const fix = await createFixDiff(root, edits, [finding.file]);
      const broken = fix.files.flatMap((file) => findNewNameProblems(file.path, file.before, file.after));
      if (broken.length > 0) throw new AbhayError("ai_answer_refused", `The new code would not run: ${broken.slice(0, 5).join("; ")}. Add the missing import or declaration as an edit of its own.`);
      return result({ proposal: { ...fix, edits, reason: showHiddenCharacters(answer.changeReason) || "The AI gave no reason." } });
    } catch (error) {
      if (!(error instanceof AbhayError) || error.code !== "ai_answer_refused") throw error;
      record.problem = error.message;
      refusals.push(error.message);
    } finally {
      await options.onAttempt?.(record);
    }
  }
  return result({ noFixReason: `No usable fix after ${MAX_ATTEMPTS} attempts. Last problem: ${refusals.at(-1)}` });
}

function parseAnswer(text: string): Answer {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AbhayError("ai_answer_refused", "The answer is not valid JSON.");
  }
  const parsed = answerSchema.safeParse(json);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "the answer"))].slice(0, 5).join(", ");
    throw new AbhayError("ai_answer_refused", `The answer does not have the required structure. Check: ${fields}.`);
  }
  return parsed.data;
}

/** Selects the imports and the code around the finding, with secrets removed. */
async function collectContext(root: string, finding: FindingInput, redactor: Redactor): Promise<Pick<PromptInput, "parts" | "flagged" | "framework">> {
  if (isSecretFile(finding.file)) throw new AbhayError("ai_answer_refused", "This file holds secrets, so it is not sent to the AI.");
  const { text, removedShare } = redactor.redact(await readProjectFile(root, finding.file));
  if (removedShare > 0.5) throw new AbhayError("ai_answer_refused", "This file is mostly secrets, so it is not sent to the AI.");

  const lines = text.split("\n");
  const slice = (from: number, to: number) => lines.slice(from - 1, to).join("\n");
  const flagged = slice(finding.startLine, finding.endLine);

  // Use fewer nearby lines when lines are very long, as in generated files.
  let context = CONTEXT_LINES;
  const range = () => [Math.max(1, finding.startLine - context), Math.min(lines.length, finding.endLine + context)] as const;
  while (context > 0 && slice(...range()).length > MAX_CODE_CHARS) context = Math.floor(context / 2);
  const [from, to] = range();
  const nearby = slice(from, to);
  if (nearby.length > MAX_CODE_CHARS) throw new AbhayError("ai_answer_refused", "The code around this finding is too long to send to the AI.");

  const parts = [{ startLine: from, text: nearby }];
  const lastImport = lines.slice(0, Math.min(from - 1, 80)).findLastIndex((line) => /^\s*import\b|\brequire\(|^\s*\} from |^from \S+ import\b/.test(line));
  if (lastImport >= 0) {
    const imports = slice(1, lastImport + 1);
    if (imports.length < 6000) parts.unshift({ startLine: 1, text: imports });
  }
  return { parts, flagged, framework: await (languageOf(finding.file) === "python" ? detectPythonFramework(root) : detectFramework(root)) };
}

const FRAMEWORKS = ["next", "nuxt", "@nestjs/core", "express", "fastify", "koa", "@hapi/hapi", "hono", "@angular/core", "vue", "svelte", "react"];

async function detectFramework(root: string): Promise<string> {
  try {
    const manifest = JSON.parse(await readProjectFile(root, "package.json")) as { dependencies?: Record<string, unknown> };
    const found = FRAMEWORKS.flatMap((name) => {
      const version = manifest.dependencies?.[name];
      // The version is project content, so only a plain version number is passed on.
      return typeof version === "string" ? [`${name} ${/^[\^~>=<\s]*\d[\w.-]{0,30}$/.test(version) ? version : "(unknown version)"}`] : [];
    });
    return found.length > 0 ? found.join(", ") : "none detected";
  } catch {
    return "unknown";
  }
}

async function detectPythonFramework(root: string): Promise<string> {
  const files = await Promise.all(["requirements.txt", "pyproject.toml", "Pipfile"].map((file) => readProjectFile(root, file).catch(() => "")));
  const found = ["django", "flask", "fastapi"].flatMap((name) => {
    // Only the name and a plain version number are passed on, never other project text.
    const match = new RegExp(String.raw`(?:^|["'])${name}(?:\[[\w, -]*\])?(?![\w.-])["'\s]*(?:[=<>~!^]+["'\s^~]*(\d[\w.]{0,30}))?`, "im").exec(files.join("\n"));
    return match ? [`${name} ${match[1] ?? "(unknown version)"}`] : [];
  });
  return found.length > 0 ? found.join(", ") : "none detected";
}
