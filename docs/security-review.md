# Security review of version 1.0

The developer's own comparison with sections 8 to 10 of the master prompt. No outside person has reviewed the platform.

| Area | State |
|---|---|
| AI answers | Checked strictly, with at most three attempts. The AI has no tools and cannot approve. Edits stay in the file with the finding. Hidden characters are refused. |
| Website text sent to the AI | Only one finding at a time, marked as data, without the name of the site, cookies and recognized personal data. Tests cover instructions hidden in a page. **Gap:** unusual personal data can be missed. |
| A fixed website problem that is not fixed | The sandbox starts the original and the fixed app and compares the same check. Only a check of the live website can mark a problem as gone, and not when the page did not answer. **Gap:** problems on pages behind a login are not seen. |
| Active tests on the wrong website | They do not exist yet. The server and the worker already demand a proof, a staging copy with a statement about its data, and new confirmations for each scan. Tests put forged jobs in the database and show that the website is not contacted. **Gap:** Abhay cannot check that a staging copy really holds no customer data. |
| Saved reports | Text of a website is escaped, and the web app always sends a report as a file, never as a page. Tests cover hostile titles and names. **Gap:** a report names weak places, so whoever gets the file can read them. |
| Secrets sent to the AI | Removed by pattern. **Gap:** unusual secrets can be missed. |
| Scanning | Project code is not run. The code and secret scanners have no network. The package scanner can reach only osv.dev, and sends the names and versions of packages. **Gap:** this can reveal the names of private packages. |
| Package updates | npm runs in a limited container without install scripts and reaches only the npm registry. The new versions are installed and tested only after approval. **Gap:** a new version can bring new problems that nobody knows yet. |
| Git history | Downloaded without checking out files, kept outside the project and deleted after the scan. |
| Hiding findings | Settings and comments in a project cannot turn off findings of the three scanners. Tests cover this. |
| Found secrets | Hidden in findings, and never part of error messages. **Gap:** the downloaded copy of a project still contains them until the project is deleted. |
| Verification | Project code runs only in limited containers. Tests with hostile projects cover network, memory, processes, disk, time, logs and tampering. **Gap:** containers share the kernel of the computer. |
| Web app | Available on 127.0.0.1 only, with Host and Origin checks and a strict content security policy. **Gap:** there is no sign-in, so other users of the same computer can use it. |
| Keys | The web app does not get the AI and GitHub keys when it is started with `npm start`. |
| Stored data | **Gap:** code, diffs and logs are stored unencrypted until the project is deleted. Evidence of website scans is deleted after 90 days or earlier. |
| Forced stops | **Gap:** a forced stop of the command-line tool can leave containers. |

Two details differ from the master prompt:

- Each verification uses two volumes. The fix is applied to its own copy before any project code runs, so the original code cannot tamper with it.
- A helper container measures disk use as root with one read-only capability. It never runs project code. It measures once a second and once more after every step that can write, so a step that fills the disk and ends quickly is found too. **Gap:** within one second, a step can still write more than the limit.

"Verified" depends on the rules and on the tests of the project. It does not show that a project is secure.
