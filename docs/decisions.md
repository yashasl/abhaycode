# Decisions

Each entry gives the decision and its reason.

## Tools and versions

- **Node.js 26 (LTS).** It runs TypeScript directly, so the command-line tool and worker need no build step. Source code uses only erasable TypeScript syntax.
- **TypeScript 6.0, not 7.** `typescript-eslint` supports versions below 6.1.
- **Prisma 7.10, not 8.** `@prisma/client` has no version 8 release, and the command-line tool and client must match.
- **Exact dependency versions.** Updates are deliberate and visible in the lockfile.

## Scanning

- **Our own Semgrep rules.** The rules published by Semgrep have a licence that limits redistribution. The rules in `packages/scanners/rules` were written for this project, so there is no licence question. They cover fewer patterns than the public registry. The rules version is a hash of the rule files.
- **No bind mounts.** Projects are copied into Docker volumes as a tar stream. No host folder is visible to a container, and SELinux needs no special labels.

## Decisions made while building the whole base version

- **Newer `effect` and `mysql2`** are set in `overrides`, because the versions that Prisma asks for have known security problems.
- **No automatic change of AI model.** When the model declines, the finding is shown without a fix.
- **Secrets are put back only on this computer.** The AI sees placeholders and can use them to find text.
- **Verification uses two volumes,** and the rescan runs beside the other checks on clean copies.
- **Asking for a different change replaces the fix at once,** so the old one can no longer be approved.
- **Dismissed findings stay dismissed in later scans** when the fingerprint is the same.
- **Jobs hold only record ids,** and database indexes allow one active job of each kind.
- **One worker per database,** enforced by a database lock.
- **Pull requests use only the GitHub API.** Repeating a job reuses its branch. A branch with other content is never changed.
- **Frontend and backend are separate folders in the web app.** Pages and API files stay thin.

## Package and secret scanning

- **Added to version 1.0 at the request of the project owner.** The master prompt planned both for later. The version number stays 1.0.0.
- **OSV-Scanner for packages, Gitleaks for secrets.** Both are open source, need no account and run from images pinned by digest.
- **Online lookup at osv.dev.** The data is always current and nothing large is downloaded. The scanner reaches only that address, through the same kind of proxy as package installs. When it fails, the scan still finishes and shows a warning.
- **The AI gets short guidance for each type of problem,** from `packages/ai/src/advice.ts`. A test checks that every rule about code has some.
- **Missing names are found by the TypeScript compiler,** which only reads the changed file. Only problems that the original does not have count. The AI gets one more try when its fix has such a problem, and verification checks again.
- **Coverage of the changed lines comes from Node.js itself** (`NODE_V8_COVERAGE`), so projects need no extra package. It never changes the result, because project code could influence it. When the positions do not match the file, the answer is "unknown", not a guess.
- **The Git history is a second download,** kept outside the project folder and deleted after the scan. A problem with it gives a warning and never stops the scan. Only secrets that the newest version no longer has are listed, once each.
- **Workflows and Dockerfiles get advice, not AI fixes,** because the sandbox cannot test them.
- **npm prepares package updates, not the AI.** It runs in a container without install scripts, changes only the lockfile (and package.json when it must), and tries the smallest change first. The result is an ordinary fix that a person approves. The AI can still never change these files.
- **Verification checks packages only for package updates.** For other fixes the lockfile cannot change. It does search for secrets, so a fix that adds one fails.
- **One finding for each package version in a lockfile,** not for each known problem. A new problem changes the fingerprint, so a dismissed package appears again.
- **No AI fixes for packages and secrets.** A secret must be replaced at its service, and a package update needs an install.
- **Gitleaks scans the folder above the project.** It reads settings from the scanned folder, so a project could otherwise hide its own secrets.

## Python

- **Added at the request of the project owner.** The master prompt lists other languages as out of scope. The version number stays 1.0.0.
- **Rule ids start with `python-`,** so the rules and findings for JavaScript and TypeScript stay the same.
- **Fixes for Python code are not tested.** Installing Python packages can run code, so this needs its own design. The result is always inconclusive, also when the project has a `package.json`, because npm checks say nothing about Python code.
- **A `requirements.txt` without exact versions gives a warning.** OSV-Scanner checks the lowest allowed version, which may not be the installed one.

## AI providers

- **Claude or Gemini, chosen by the name of the model.** There is no extra setting that could disagree with the model.
- **Agreement belongs to one company.** After a change, each project asks again. The worker checks this too, right before anything is sent.
- **Gemini is called without a package.** It is one request, so no dependency is needed. Redirects are refused, and the key is sent only in a header.
- **The web app knows the name of the model,** to show the right company. It never gets the key.

## Website check

- **Proof before every scan.** The DNS record or file is looked up again each time, because a site can change hands. The worker checks this too, not only the web app.
- **One exit.** Scan containers are in a network without internet. Their only way out is a gate that forwards to the one checked address and enforces the limits. It never looks up a name, so a changed DNS answer has no effect.
- **Page bodies never reach the database.** The downloader reports only chosen headers, the names and settings of cookies, and addresses without the values after "?". The other tools read the bodies in containers without a network. Everything is deleted at the end.
- **No HTTP Observatory.** It sends its own requests without a speed limit, follows redirects to other sites and needs a web server and a database client. Our own header checks use the pages that were already read. There is no A to F grade.
- **A DNS record is missing only when the domain's own name server says so.** Some networks hide records. Without a clear answer, the result is "could not test".
- **"Could not test" is never shown as passed,** and always has a reason.
- **Links that look like they do something are not opened,** such as sign out, delete or add to cart, because a site can change data after a simple request.
- **Slow pages are compared with the start page.** Only a slower start page means that the whole site has a problem.
- **Nuclei runs 24 reviewed templates, never a whole folder.** Each one was read, only sends GET requests, keeps its signature and has a reason in `nuclei-reviewed.json`. Templates that send many requests, sign in, or download a server's memory are left out. Abhay compares the number of planned requests with its own list, because Nuclei skips a changed template without an error.
- **One address at a time.** Nuclei's `-c 1` still opens many connections for one template, so `-pc 1` is needed too. Its speed is set to half the limit, because its counter works with whole seconds.
- **Between groups of 25 addresses, Abhay measures the start page.** Nuclei cannot notice that a site gets slow.
- **What was found stays.** When a later part of a check fails, its problems are still shown, with a note. Without a problem, such a check is "could not test".
- **ZAP never contacts the site.** Its crawler has no exact speed limit. So it reads the traffic that the downloader saved, in a container without a network. Rules that repeat our own checks only add "ZAP" as a second source.
- **testssl.sh has its own limits,** 5 new connections each second and at most 4 minutes, because each connection tests one setting. It is not changed and runs as a separate program. Tests that use a fault are left out.
- **Recognized software is information, not a problem.**
- **Website and code findings stay in separate tables.** A code finding always has a file and a line, and a website finding never does. One page shows both in one list.
- **Sending website findings to an AI needs its own agreement,** for each website and each company. The agreement for code does not count. The page builds its preview with the same function that builds the request, so both are always equal.
- **An AI answer about a website is only text.** It is saved in its own record and cannot change a result, start a scan or dismiss anything. An answer with extra fields, or one that calls the site secure, is refused. Web addresses are taken out, because a hidden instruction could use them to lead the reader to a harmful page.
- **At most 30 AI requests and about 150,000 tokens for each scan.**
- **Places in the code are found by reading, never by running.** The code scan parses JavaScript, TypeScript and the settings files of Next.js, Vercel and Netlify. It is a list of known patterns, so it can miss a setting that is built in an unusual way. Then the answer is "Not found in the code", not a guess.
- **A place is `confirmed` only when the code shows the same value, name or version as the website.** A header that nothing sets can only be `likely`. With several Express apps, Abhay asks the user to choose.
- **Secrets on the website and in the code are compared by a keyed hash.** The key is in Abhay's data folder and not in the database, so the hashes alone cannot be used to test guesses.
- **A website problem becomes a finding of the code before it is fixed.** So the diff, approval, sandbox and pull request are the same as for every other fix. Its text comes only from Abhay, because text of a website must not reach the AI as if it were part of the task.
- **The app runs without any network in the sandbox.** Abhay's visitor shares the closed network of the app container, so apps that listen only on 127.0.0.1 work too. An app that needs a database usually cannot start, and then the result is `inconclusive`.
- **Check again is a scan with one check.** So it has the same proof, agreement, speed limits and Stop button. When the page with the problem does not answer, the result says so and never counts as fixed.
- **The rules for active tests were built before the tests.** The tests themselves do not exist, and both the web API and the worker refuse them. A scan of an active level never falls back to the safe checks, because its result would look like an active one.
- **A staging copy counts only after a person's statement** that it holds no real customer data. Choosing "Staging copy" when adding a site is not enough. Marking the site as live takes the statement back and stops active scans that wait or run.
- **Consent for active tests belongs to one scan.** It is saved in the same step as the scan, and a rule of the database refuses it without one. Tests that may change data need two confirmations. Consent for safe checks stays valid, as before.
- **Active tests are refused on `vercel.app` addresses,** because Vercel does not allow them on its free plan and Abhay cannot see the plan. Abhay does not recognize Vercel behind an own domain yet.
- **A saved report is one HTML file that loads and runs nothing.** It opens without Abhay, and the browser can print it as a PDF, so no PDF library is needed. A policy inside the file forbids scripts, images and connections, and text from a website is escaped. The Markdown version escapes links, images and HTML too.
- **A report leaves out code, evidence and dismissed problems.** It is made to be shared. It says how many problems were left out, which checks could not be done, and that it does not mean the rest is secure.
- **A missing problem is not always a fixed problem.** Two scans of a website are compared by the fingerprints of their problems. A problem is "no longer found" only when the same check ran to its end, in a finished scan that read at least as many pages. The same rule decides what is "new". When the text that identifies a problem changes, for example a version number, it is shown as one problem gone and one new.
- **Old evidence is deleted, the result stays.** Without the result, a dismissed finding would come back.

## Working method

- **All seven phases were built in one go.** The master prompt asks for a stop after each phase. The project owner later asked for the whole base version at once, with commits pushed to GitHub. The hand scoring of at least 30 AI fixes (phase 3) is still to be done by the owner.
