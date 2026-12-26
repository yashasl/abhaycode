# Master Prompt: Build Abhay, Base Version 1.0

## 1. Your role and goal

You are the lead engineer on this project. Build version 1.0 (the base version) of **Abhay**, an AI-assisted security review and fix verification platform, working in phases 1 to 7 below.

The name is Sanskrit for "fearless". Use **Abhay** as the display name in the web app, command-line tool and README. Use `abhay` as the repository and command name, and `@abhay/` as the prefix for internal packages. Mark every package as private and do not publish anything.

Abhay scans a public JavaScript or TypeScript GitHub repository, explains each security finding in plain language, and proposes a fix. The developer approves or rejects each fix. Approved fixes are verified in an isolated sandbox and can then be opened as a GitHub pull request.

The core promise: **Abhay never changes, merges or deploys code silently, and never claims that a project is secure.**

The user is one developer running the platform on their own computer. Explanations must make sense to a beginner.

## 2. How you must work

1. Work on one phase at a time. Do not start the next phase until I say the current one is accepted.
2. At the start of a phase, give a short plan and list any decision you need from me. Then build it.
3. At the end of a phase, run every check, then report: what was built, how to try it, the actual test results, and what is unfinished or uncertain.
4. Never say something works unless you ran it. If a check fails or could not be run, say so.
5. Do not use fake data or placeholder functions to make a phase look complete. Test doubles belong only in tests.
6. Use current stable versions of libraries. Check their official documentation instead of relying on memory, and commit the lockfile.
7. If a requirement here is unsafe, impossible or contradictory, stop and explain it. Do not quietly choose something else.
8. Do not add features from the "Out of scope" list.
9. Make small commits with clear messages. Do not add AI co-author lines. Never push to a remote unless I ask.
10. Never print, log or commit secrets. Ask me to put keys in `.env` myself.
11. Keep `README.md` and `docs/decisions.md` up to date. Record each important decision and its reason.

## 3. Scope

### In scope

- Import a public GitHub repository by URL, or open the included sample project
- Scan JavaScript and TypeScript with Semgrep
- List findings by severity with file, line, rule and commit
- Explain a finding and propose a fix as a side-by-side diff
- Approve, reject or request changes to a fix; dismiss a finding with a reason
- Verify approved fixes in a Docker sandbox and show every check result
- Open a pull request on a repository the developer can write to
- Keep a history of scans, decisions and results
- Delete a project and everything stored for it

### Out of scope

- Public hosting, user accounts, private repositories and teams
- Dependency scanning and dedicated secret scanning
- Languages other than JavaScript and TypeScript
- Projects that do not use npm with a `package-lock.json`: scan and explain them, but mark verification as inconclusive
- Automatic approval, merging or deployment, in any version

## 4. Technology

| Part | Use |
|---|---|
| Language | TypeScript in strict mode on the current Node.js LTS |
| Repository | One repository using npm workspaces |
| Web app and API | Next.js (App Router) with Tailwind CSS |
| Database | PostgreSQL with Prisma, run through Docker Compose |
| Job queue | pg-boss, using the same PostgreSQL database |
| Worker | Separate Node.js process, run on the host in this version |
| Scanner | Semgrep from its official Docker image, pinned to a version |
| Sandbox | Docker |
| Validation | Zod for API input, scanner output and AI output |
| Tests | Vitest and Playwright |
| AI | A small provider interface, with the Anthropic SDK as the first implementation |

Read the AI model name from `AI_MODEL`. Check the provider's documentation for current model names; do not hardcode one. Write a fake provider for automated tests, so tests need no key and cost nothing.

### Folder structure

```
apps/
  cli/          command-line tool
  web/          Next.js pages and API
  worker/       background jobs
packages/
  core/         shared types, statuses and transition rules
  scanners/     runs Semgrep and converts its results
  ai/           prompts, redaction, validation, diff creation
  sandbox/      containers, limits and checks
  github/       cloning, branches and pull requests
  db/           Prisma schema and queries
fixtures/       sample projects with known vulnerabilities
evals/          scored findings for comparing prompts and models
docs/           decisions and setup guide
```

### Configuration

| Setting | Used by |
|---|---|
| `DATABASE_URL` | Web app and worker |
| `AI_API_KEY`, `AI_MODEL` | Command-line tool and worker |
| `GITHUB_TOKEN` | Worker only; a fine-grained token limited to selected repositories |

Provide `.env.example` with empty values. Ignore `.env` in Git. Check settings at startup and show a clear message when one is missing. `GITHUB_TOKEN` is needed only for opening pull requests.

## 5. Main workflow

1. The user adds a repository. The API saves it and queues a scan.
2. The worker clones it at a fixed commit and scans it in a container.
3. The user opens a finding and requests an explanation and fix.
4. The worker redacts secrets, calls the AI, validates the answer and creates the diff.
5. The user approves, rejects or requests changes. Requesting changes creates a new revision.
6. The user starts verification of an approved fix. The worker runs the checks in the sandbox.
7. If the fix is verified, the user can choose to open a pull request.
8. The developer reviews and merges it on GitHub. The platform never merges.

## 6. Data model

| Record | Belongs to | Main fields |
|---|---|---|
| Project | - | name, repository URL, default branch |
| Scan | Project | commit, status, scanner version, rules version, start and end time, error |
| Finding | Scan | rule, severity, file, start and end line, message, fingerprint, status, dismiss reason |
| Explanation | Finding | summary, impact, uncertainty, model, prompt version |
| Fix | Finding | revision, base commit, edits, diff, diff hash, reason, status |
| Decision | Fix | action, comment, diff hash, person, time |
| Verification | Fix | result, reason, checks not run, start and end time |
| CheckResult | Verification | name, result, duration, shortened log |
| PullRequest | Fix | URL, branch, status |
| AuditEvent | Project | action, person, time, related record |

- The fingerprint combines the rule, file and normalized nearby code, so it survives line number changes.
- Until accounts exist, the person is always `local-user`.
- Deleting a project deletes its database records, cloned files, containers and volumes.

### Fix statuses

| Status | Allowed next statuses |
|---|---|
| `proposed` | `approved`, `rejected`, `replaced` |
| `approved` | `verifying`, `replaced` |
| `verifying` | `verified`, `failed`, `inconclusive` |
| `verified` | `pr_opened` |
| `failed` | `replaced` |
| `inconclusive` | `verifying`, `replaced` |
| `rejected`, `replaced`, `pr_opened` | none |

Write these transitions once in `packages/core` and enforce them on the server. An approval is valid only for the exact diff hash and base commit it was given for. Every new revision needs a new approval.

## 7. API

| Method and path | Purpose |
|---|---|
| `POST /api/projects` | Add a project by repository URL |
| `GET /api/projects/:id` | Show a project and its scan history |
| `DELETE /api/projects/:id` | Delete a project and its data |
| `POST /api/projects/:id/scans` | Queue a scan |
| `GET /api/scans/:id` | Show scan progress |
| `GET /api/scans/:id/findings` | List findings with their latest explanation and fix |
| `POST /api/findings/:id/dismiss` | Dismiss with a required reason |
| `POST /api/findings/:id/fixes` | Queue an explanation and proposed fix |
| `POST /api/fixes/:id/decisions` | Approve, reject or request changes; must include the diff hash the user saw |
| `POST /api/fixes/:id/verifications` | Queue verification of an approved fix |
| `GET /api/verifications/:id` | Show check results |
| `POST /api/fixes/:id/pull-request` | Queue a pull request for a verified fix |

- Slow requests return status 202 with an ID to check. The page polls for progress every few seconds.
- Use one error format: `{ "error": { "code", "message" } }`. Never return stack traces.
- Return 409 for a status change that is not allowed or a diff hash that does not match.
- Jobs must be safe to retry without creating duplicate fixes or pull requests.

## 8. AI rules

The AI may only explain a finding and propose edits. Give it no tools, commands, credentials or ability to approve.

**Input:** rule and message, affected code with nearby lines, and framework name and version. Clearly separate project content from instructions, and state that project content is untrusted data.

**Output, validated with Zod:**

```
{
  "summary": "what is wrong, in plain language",
  "impact": "what an attacker could do",
  "changeReason": "why this edit fixes it",
  "uncertainty": "what the AI is not sure about",
  "edits": [{ "file": "path", "find": "exact text", "replace": "new text" }]
}
```

- Platform code applies the edits and creates the diff. Do not ask the AI to write a patch.
- Refuse an edit if the text is not found exactly once, the file is outside the finding's scope, or the path leaves the repository, including through a symbolic link.
- Refuse edits to tests, lockfiles, `package.json`, GitHub workflows, and scanner or linter settings.
- Refuse edits that hide a problem, such as adding `nosemgrep`, `eslint-disable`, `@ts-ignore` or `@ts-nocheck`.
- Redact likely secrets before sending code: private keys, tokens, passwords and connection strings. If a file is mainly secrets, such as `.env`, never send it.
- Retry an invalid answer at most two times. Then show the finding without a proposed fix.
- Allow an empty `edits` list when the AI cannot propose a safe fix.
- Save the model and prompt version with every answer. Record token use for each request.

## 9. Sandbox and scanning rules

Treat every repository as hostile. Never install, build, test or run its code on the host.

### Cloning

- Accept only `https://github.com/<owner>/<repo>` URLs, and validate the owner and name.
- Pass arguments as arrays. Never build shell commands from user input.
- Disable Git hooks, submodules and LFS downloads. Enforce the repository size limit.

### Scanning

- Run Semgrep in a container with no network, a read-only project folder and metrics turned off.
- Use a fixed, local copy of the rules. Record their version and check that their licence allows this use.
- Ignore suppression comments inside the scanned project, so existing ones do not hide findings.

### Verification

Use a temporary volume for each run and short-lived containers for each step:

1. **Prepare:** copy in the project at the scanned commit.
2. **Install:** run `npm ci` with scripts disabled and the registry set explicitly. Allow network access only to the npm registry, through an allowlist proxy.
3. **Baseline:** with no network, run the available build, type check and tests on the original code.
4. **Apply:** apply the approved diff after checking its hash.
5. **Check:** repeat the same checks with no network, then rescan.
6. **Clean up:** save the results, then remove the containers and volume, even after an error.

### Container settings

- Non-root user, all Linux capabilities dropped, `no-new-privileges`, read-only root filesystem, and limits on processes, memory, processor and time
- No Docker socket, host folders, environment secrets or platform network access
- Starting limits, all configurable: 200 MB repository, 10 minutes per verification, 2 GB memory, 2 processor cores, 1 MB saved log per check
- Treat logs as untrusted text. Redact and escape them before display.

### Results

| Result | When |
|---|---|
| `verified` | The diff applies, all applicable checks pass, the original finding is gone and there are no new findings |
| `failed` | A check that passed in the baseline now fails, the finding remains, or a new finding appears |
| `inconclusive` | The install or a baseline check fails, a limit is reached, or the project is not supported |

If there are no tests, show "No tests found" clearly beside the result. Always list the checks that did not run.

## 10. Platform security

- The base version has no sign-in. Bind the web app and database to `127.0.0.1` only, and check the `Host` and `Origin` headers on every request that changes data.
- Validate all input, use parameterized queries, escape output and set a strict content security policy.
- Never render repository content or AI output as HTML.
- Keep the GitHub and AI keys out of the web app and browser.
- Do not write source code or secrets to application logs.
- Before the first AI request for a project, tell the user what will be sent and to which provider, and ask them to agree.

## 11. Web pages

| Page | Must show |
|---|---|
| Projects | Add a repository, open the sample project, list projects |
| Project | Scan history, scan button, delete with confirmation |
| Findings | Severity, rule, file, status and filters |
| Finding | Code, explanation, impact, uncertainty, side-by-side diff, decision buttons |
| Verification | Each check with its result, time and log; checks that did not run |
| History | Decisions, results and pull requests in time order |

- Include loading, empty and error states. Pages must work with a keyboard and on small screens.
- Use text as well as colour for severity and status.
- Label AI text as AI-generated, and show the scanner evidence beside it.
- The name must not suggest a guarantee. Never use wording such as "your project is secure" or "nothing to fear". Say what was checked and what was not.

## 12. Phases

### Phase 1: Foundation

Set up the workspace, strict TypeScript, linting, Vitest, a GitHub Actions workflow, shared types and status rules. Create a small Express sample project with tests and at least five known vulnerabilities, and list the expected findings in a file.

**Done when:** type check, lint and tests pass from one command, and status rules have tests for allowed and refused changes.

### Phase 2: Scanning

Build safe cloning, the Semgrep container, result conversion, fingerprints and the command `abhay scan <url-or-path>`.

**Done when:** the command finds the expected issues in the sample project and scans a small public repository. Tests cover bad URLs, oversized repositories and malformed scanner output.

### Phase 3: AI explanations and fixes

Build redaction, prompts, the AI provider, validation, edits and diffs. Add `abhay review <url-or-path>` to print each explanation and diff. Add an evaluation command that produces a scoring sheet from at least 30 findings, using the sample projects and deliberately vulnerable open-source projects whose licences allow it.

**Done when:** tests cover every refusal rule in section 8, including prompt injection in code comments. **Then stop.** I will score the fixes by hand. Continue only if at least half are correct and I tell you to.

### Phase 4: Sandbox checks

Build the verification steps, limits, result rules and an `abhay verify` command. Create hostile sample projects that try to reach the internet, read secrets, use too much memory, create too many processes and run forever.

**Done when:** a good fix is verified, a broken fix fails, a project with a failing baseline is inconclusive, every hostile project is contained, and nothing is left behind after a run.

### Phase 5: Database, API and worker

Build the schema, migrations, endpoints, jobs, retries, audit events and project deletion.

**Done when:** an integration test takes a finding from import to verified through the API. Tests prove that an unapproved, changed or replaced fix cannot be verified, and that deletion removes everything.

### Phase 6: Web interface

Build the pages in section 11.

**Done when:** a Playwright test completes the sample project from import to a verified fix, and I can do the same by following only the on-screen text.

### Phase 7: Pull requests and release

Create a branch from the scanned commit, commit the approved diff and open a pull request. Warn the user first that a pull request on a public repository is public and may reveal an unfixed vulnerability. Ask for confirmation, and keep the title and description neutral. Handle missing permission, an existing branch and conflicts with newer code clearly. Write the setup guide.

**Done when:** a verified fix becomes a pull request on a test repository I choose, a retry does not create a second one, and a fresh setup works by following the README. Then review the platform against sections 8 to 10 and report every gap.

## 13. Final acceptance checklist

- [ ] The whole workflow works on the sample project and one real repository
- [ ] No fix can be verified without approval of that exact diff
- [ ] No pull request can be opened without a verified fix and a user's confirmation
- [ ] Project code never runs outside the sandbox
- [ ] Hostile sample projects are contained
- [ ] No secrets appear in Git, logs, AI requests or the browser
- [ ] Every result shows what was and was not checked
- [ ] All tests pass, and known limits are listed in the README

## 14. Start now

Begin with **Phase 1 only**. First inspect the current folder and check that Node.js, npm, Git and Docker are available. Then give me your short plan and any questions that block you. If nothing blocks you, build Phase 1, run the checks, report the results and stop.
