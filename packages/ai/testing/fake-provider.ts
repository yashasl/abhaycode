import { AI_PROVIDERS } from "@abhay/core";
import type { AiProvider, AiRequest, AiResponse } from "../src/provider.ts";

type Reply = string | object | Partial<AiResponse>;

/** For automated tests only. Returns prepared answers and records what it was sent. */
export class FakeProvider implements AiProvider {
  /** Takes the place of the usual company, so the agreement of a project is checked as always. */
  readonly name = AI_PROVIDERS.anthropic.name;
  readonly requests: AiRequest[] = [];
  readonly #reply: (request: AiRequest, count: number) => Reply;

  constructor(reply: Reply[] | ((request: AiRequest, count: number) => Reply)) {
    this.#reply = Array.isArray(reply) ? (_request, count) => reply[Math.min(count, reply.length - 1)] ?? "" : reply;
  }

  async complete(request: AiRequest): Promise<AiResponse> {
    const reply = this.#reply(request, this.requests.length);
    this.requests.push(request);
    const base = { model: "fake-model", inputTokens: 100, outputTokens: 50, text: "" };
    if (typeof reply === "string") return { ...base, text: reply };
    if ("stopped" in reply || "text" in reply) return { ...base, ...reply };
    return { ...base, text: JSON.stringify(reply) };
  }
}

const answer = (edits: { file: string; find: string; replace: string }[]) => ({
  summary: "Text from the visitor is used in a dangerous place.",
  impact: "An attacker could send special text to misuse the page.",
  changeReason: "The change treats the text as plain data.",
  uncertainty: "I have not seen the rest of the project.",
  edits,
});

const SITE_ANSWER = { summary: "Your website shows something that visitors should not see.", impact: "Someone could use it to learn more about your site.", steps: ["Open the settings of your hosting provider.", "Change the setting and scan again."], uncertainty: "I have only seen this one finding." };

/** Correct fixes for some findings in fixtures/express-sample, chosen by the rule in the request. */
export function sampleProjectProvider(): FakeProvider {
  return new FakeProvider((request) => {
    if (request.user.startsWith("Website finding.")) return SITE_ANSWER;
    const rule = /- Rule: (\S+)/.exec(request.user)?.[1];
    if (rule === "sql-injection") {
      const file = "src/users.js";
      if (request.user.includes("<developer_request")) {
        return answer([
          { file, find: "const sql = `SELECT id, name FROM users WHERE email = '${req.query.email}'`;", replace: 'const findByEmail = db.prepare("SELECT id, name FROM users WHERE email = ?");' },
          { file, find: "const rows = db.prepare(sql).all();", replace: "const rows = findByEmail.all(String(req.query.email));" },
        ]);
      }
      return answer([
        { file, find: "const sql = `SELECT id, name FROM users WHERE email = '${req.query.email}'`;", replace: 'const sql = "SELECT id, name FROM users WHERE email = ?";' },
        { file, find: "db.prepare(sql).all()", replace: "db.prepare(sql).all(String(req.query.email))" },
      ]);
    }
    if (rule === "code-injection") {
      // Removes the danger but breaks the tested behaviour.
      return answer([{ file: "src/account.js", find: "const total = eval(req.query.formula);", replace: "const total = Number(req.query.formula);" }]);
    }
    return answer([]);
  });
}
