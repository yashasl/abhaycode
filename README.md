# Abhay

Abhay (अभय, Sanskrit for "fearless") scans a JavaScript, TypeScript or Python project for security problems in its code, secrets left in its files and npm or Python packages with known problems. For GitHub projects, it also looks for secrets in older commits. It explains problems in the code in plain language and proposes fixes, and it can prepare updates of npm packages. You approve or reject every fix. Approved fixes are tested in an isolated sandbox and can then become a GitHub pull request.

**Abhay never changes, merges or deploys code silently, and it never claims that a project is secure.**

Version 1.0 is for one developer who runs it on their own computer.

## Start

You need [Node.js 26](https://nodejs.org), Git and [Docker](https://docs.docker.com/get-docker/) with Docker Compose. Docker must be running.

```sh
npm install
cp .env.example .env     # then set DATABASE_URL as shown below
npm run database         # starts PostgreSQL and creates the tables
npm start                # starts the web app and the worker
```

```
DATABASE_URL=postgresql://abhay:abhay@127.0.0.1:5433/abhay
```

Open <http://127.0.0.1:3000> and choose **Open the sample project**. The first scan downloads the scanners, which can take a few minutes. Press Ctrl+C to stop.

For explanations and fixes, also set `AI_API_KEY` and `AI_MODEL`. For pull requests, set `GITHUB_TOKEN`. See the [setup guide](docs/setup.md).

## Command line

```sh
npm run abhay -- scan <url-or-path>
npm run abhay -- review <url-or-path>
npm run abhay -- verify <url-or-path> --fixes <file>
npm run abhay -- eval --list
```

## How the code is organized

```
apps/
  web/src/app/         pages and API addresses (thin)
  web/src/frontend/    FRONTEND: components, browser helpers, styles
  web/src/backend/     BACKEND of the web app: request checks, queries, connections
  worker/              BACKEND: background jobs (scan, fix, verification, pull request, deletion)
  cli/                 command-line tool
packages/
  db/                  BACKEND: database schema, migrations, job queue, rules for data changes
  core/                shared types, statuses, limits, safe paths
  scanners/            Semgrep with our rules, Gitleaks, OSV-Scanner and result conversion
  ai/                  prompts, redaction, answer checks, diffs
  sandbox/             containers, limits, verification
  github/              cloning and pull requests
fixtures/              sample projects, vulnerable on purpose
evals/                 scoring of AI fixes
tests/                 browser tests and shared test helpers
docs/                  setup guide, decisions, security review
```

The web app saves requests and shows results. The worker does the slow and risky work.

## Checks

```sh
npm run check             # types, lint and unit tests
npm run test:docker       # scanner and sandbox, including hostile projects
npm run test:integration  # API, database and worker (needs npm run database)
npm run test:e2e          # browser (first: npx playwright install chromium)
```

Tests use prepared AI answers and a copy of the GitHub API. They need no keys.

## Known limits

- The rules in `packages/scanners/rules` cover common patterns only. Many problems are not found.
- Packages are checked only when the project has a `package-lock.json`, `npm-shrinkwrap.json`, `yarn.lock`, `pnpm-lock.yaml`, `requirements.txt`, `poetry.lock`, `Pipfile.lock` or `uv.lock`. A `requirements.txt` needs exact versions. Their names and versions are sent to [osv.dev](https://osv.dev). When the check cannot run, the scan page says so.
- For GitHub projects, the last 5,000 commits of the scanned branch are searched for secrets too, but not other branches. The history must fit in the size limit. For a local folder, only the current files are searched. The scan page says when the history was not searched.
- GitHub workflows and Dockerfiles are checked for a few common mistakes. The AI does not change them.
- "Login without a limit" is only a hint: the limit can be in another file.
- The AI proposes fixes only for problems in the code, not for packages or secrets.
- Package updates are prepared by npm in the web app, not on the command line. They need a `package-lock.json` or `npm-shrinkwrap.json` in the main folder, and a version that fixes every known problem of the package.
- Verification supports npm projects with a `package-lock.json`. Changes to Python code are not tested, so their result is always inconclusive. Projects that need install scripts, a database or the internet to build or test can give an inconclusive result.
- Abhay says whether the tests ran the changed lines. This is a hint: project code can influence it, and with tools such as Vitest it is often unknown. A line that ran is not always a line that was checked.
- The check for missing names reads one file at a time and covers JavaScript and TypeScript only.
- Checks run on Node.js 26, whatever version the project asks for.
- Secrets are removed by pattern before code is sent to the AI. Some can be missed.
- Containers share the kernel of your computer. A virtual machine would isolate more strongly.
- The automatic tests use prepared AI and GitHub answers. Real requests were tried by hand with Google Gemini and a test repository, not with Anthropic.

See the [security review](docs/security-review.md) for more.
