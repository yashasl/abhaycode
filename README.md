# Abhay

Abhay (अभय, Sanskrit for "fearless") scans a JavaScript, TypeScript or Python project for security problems in its code, secrets left in its files and npm or Python packages with known problems. For GitHub projects, it also looks for secrets in older commits. It explains problems in the code in plain language and proposes fixes, and it can prepare updates of npm packages. You approve or reject every fix. Approved fixes are tested in an isolated sandbox and can then become a GitHub pull request.

Abhay can also check your own live website. You first prove that the site is yours. Then it reads your pages slowly and reports problems in plain language. It only finds and reports: it never breaks in, floods or changes anything.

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
npm run abhay -- check-site <address> --proof dns   # or: --proof file
npm run abhay -- check-site <address>
npm run abhay -- check-site <address> --report report.html   # or: report.md
```

## Check your website

1. Open a project, enter the address of your website and choose **Add website**.
2. Prove that it is yours, with a DNS record or a small text file on the site. Abhay looks this up again before every scan.
3. Confirm that you may test the site, and start the scan. **Stop now** ends it within seconds.
4. Open a result to read what it means, what Abhay saw and how to fix it. If it is not a problem, dismiss it with a reason, and later scans remember that.
5. **All results in one list** on the project page shows the problems of your code and your websites together.
6. Scan the code of the project too. Then each website result shows where it comes from in your code, for example `src/app.js:8`, and how sure Abhay is. If the place is wrong, choose the right one yourself.
7. For headers, cookies and the setting for other websites (CORS), choose **Fix this in the code**. You review the change as for every other fix. Abhay then starts your app without internet, with and without the change, and repeats the website check on both.
8. Put the new version online and choose **Check again**. Only this check of the live website can say "No longer found on the site".

### See what changed

Scan the same website again, and the results start with **Since the last scan**: what is new, what is no longer found and what is still there. When a check could not run again, when the scan stopped early or when it read fewer pages, Abhay says "Not checked again" and does not call the problem gone. The saved report has the same comparison.

### Save a report

On the page with all results, **Save the report** gives you one file with every open problem, why it matters and how to fix it. Open it in any browser to read it, or print it there as a PDF. **Save as Markdown** gives the same as text. The report has no code, no evidence and no found keys, but it names weak places, so share it only with people you trust.

Every result has an explanation from Abhay itself. You can also ask an AI to explain one in more detail. Abhay first shows exactly what is sent, and asks for your agreement for that website. The name of the website, cookies and whole pages are never sent. The evidence of a scan is deleted after 90 days, or after 30 or 7 if you choose so.

This needs Docker 28 or newer. A scan sends at most 2 requests each second, reads at most 50 pages and follows `robots.txt`. Only the encryption check is faster: it opens up to 5 short connections each second, for less than a minute on most sites. A scan of a small site takes about 2 to 3 minutes and sends about 100 requests. It checks:

- the certificate, the encryption settings and the redirect to HTTPS
- private files that everyone can open, from a list of 80 known addresses such as `.env`, `.git` and database copies
- security headers, cookies, CORS, error messages and other signs of problems inside pages
- old JavaScript libraries, keys in public files and software without security updates
- the DNS records for email and certificates, and `security.txt`

The first scan downloads about 6 GB of scanners. To do that earlier, run `npm run images -- website`. The [list of tools and data](THIRD_PARTY.md) has every version and licence.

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
  website/             website addresses, ownership proof, website checks and their data
  scanners/            Semgrep with our rules, Gitleaks, OSV-Scanner and result conversion
  ai/                  prompts, redaction, answer checks, diffs
  sandbox/             containers, limits, verification
  github/              cloning and pull requests
fixtures/              sample projects and practice websites, vulnerable on purpose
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

- The website check reads only pages that a visitor sees without signing in. It sends no forms and does not test the server behind the pages. Private files are found only at known addresses, and the recognized software is a guess.
- **Active tests do not exist yet.** So the website check cannot confirm problems such as SQL injection on a website. The code scan finds some of them in the code. You can already mark a site as a staging copy, and the rules for such tests are built and tested, but there is nothing to start.
- The encryption check looks at settings. It does not try known attacks on them, such as Heartbleed.
- The website check recognizes a login cookie by its name, and a library by its text or address. Both can be wrong, and libraries packed into other files can be missed.
- The dates and library problems for the website check are saved in `packages/website/data`. Refresh them with `node scripts/update-website-data.ts`.
- Proof of ownership was tested with practice websites only, not yet with a real domain.

See the [security review](docs/security-review.md) for more.
