# Abhay

Abhay (अभय, Sanskrit for "fearless") scans a JavaScript or TypeScript project for security problems, explains each one in plain language and proposes a fix. You approve or reject every fix. Approved fixes are tested in an isolated sandbox and can then become a GitHub pull request.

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

Open <http://127.0.0.1:3000> and choose **Open the sample project**. The first scan downloads the scanner, which can take a few minutes. Press Ctrl+C to stop.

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
  scanners/            Semgrep, our rules and result conversion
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
- Verification supports npm projects with a `package-lock.json`. Projects that need install scripts, a database or the internet to build or test can give an inconclusive result.
- Checks run on Node.js 26, whatever version the project asks for.
- Secrets are removed by pattern before code is sent to the AI. Some can be missed.
- Containers share the kernel of your computer. A virtual machine would isolate more strongly.
- No real AI request and no real pull request has been made while building this version. Both are tested only with prepared answers.

See the [security review](docs/security-review.md) for more.
