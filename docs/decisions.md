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

## Working method

- **All seven phases were built in one go.** The master prompt asks for a stop after each phase. The project owner later asked for the whole base version at once, with commits pushed to GitHub. The hand scoring of at least 30 AI fixes (phase 3) is still to be done by the owner.
