# Third-party data

These files are data, not part of Abhay's own source. Refresh them with
`node scripts/update-website-data.ts`, and read the difference before you keep it.

| File | Source | Licence | Used for |
|---|---|---|---|
| `public-suffix-list.dat` | https://publicsuffix.org/ (unchanged) | MPL-2.0 | Tell one owner's domain apart from shared hosting, such as `name.github.io` |
| `jsrepository.json` | https://github.com/RetireJS/retire.js (unchanged) | Apache-2.0 | Known problems in JavaScript libraries |
| `end-of-support.json` | https://endoflife.date/ (only versions and dates) | MIT | Dates when security updates end |
