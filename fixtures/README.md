# Sample projects

**These projects are vulnerable on purpose. Never deploy them.**

- `express-sample`: small Express app with known vulnerabilities and tests. `expected-findings.json` lists what a scan must report.
- `ts-sample`: small TypeScript project with a build, type check and tests.
- `python-sample`: small Flask app with known vulnerabilities. It has an `expected-findings.json` too.
- `rules-sample`: one example for each other rule, and safe code that must not be reported. Never run.
- `hostile/`: projects that attack the sandbox. Used only by the sandbox tests.
