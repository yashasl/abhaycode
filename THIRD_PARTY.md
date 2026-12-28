# Third-party tools and data

Abhay starts these tools as separate programs in containers, or reads the data files. None of them is changed.
Container images are pinned by digest in `packages/sandbox/src/docker.ts`. A test fails when a tool or file is missing here.

## Tools

| Tool | Version | Licence | Source | Used for |
|---|---|---|---|---|
| Node.js | 26 | MIT | https://github.com/nodejs/node | Runs projects under test, the gate and the page downloader |
| Semgrep | 1.190.0 | LGPL-2.1 | https://github.com/semgrep/semgrep | Finds problems in code, with Abhay's own rules |
| Gitleaks | 8.30.1 | MIT | https://github.com/gitleaks/gitleaks | Finds secrets in code and public scripts |
| OSV-Scanner | 2.8.1 | Apache-2.0 | https://github.com/google/osv-scanner | Finds packages with known problems |
| Nuclei | 3.11.1 | MIT | https://github.com/projectdiscovery/nuclei | Asks a website for well-known private files |
| httpx | 1.13.1 | MIT | https://github.com/projectdiscovery/httpx | Recognizes software on the start page |
| testssl.sh | 3.2.5 | GPL-2.0 | https://github.com/testssl/testssl.sh | Checks the certificate and the encryption settings |
| ZAP | 2.17.1 | Apache-2.0 | https://github.com/zaproxy/zaproxy | Reads saved pages for signs of problems |
| Retire.js | 6.1.3 | Apache-2.0 | https://github.com/RetireJS/retire.js | Recognizes old JavaScript libraries |
| CSP Evaluator | 1.1.8 | Apache-2.0 | https://github.com/google/csp-evaluator | Judges a Content-Security-Policy |

## Data

| File in `packages/website/data` | Version | Licence | Source | Used for |
|---|---|---|---|---|
| `public-suffix-list.dat` | in the file | MPL-2.0 | https://publicsuffix.org/ | Tells one owner's domain apart from shared hosting |
| `jsrepository.json` | see Git history | Apache-2.0 | https://github.com/RetireJS/retire.js | Known problems in JavaScript libraries |
| `end-of-support.json` | in the file | MIT | https://endoflife.date/ | Dates when security updates end |
| `nuclei/` | 10.5.5 | MIT | https://github.com/projectdiscovery/nuclei-templates | The 24 reviewed Nuclei templates, unchanged and with their signatures |

`packages/website/data/nuclei-reviewed.json` is Abhay's own list with the reason for each template.
Packages from npm are listed with exact versions in `package-lock.json`.
