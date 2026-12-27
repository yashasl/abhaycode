# Setup guide

## Tools

Install Node.js 26, Git and Docker with Compose. Your user must be able to run `docker` without `sudo`.

## Settings

Copy `.env.example` to `.env`. Git ignores this file. Never share it. Restart Abhay after a change.

| Setting | Value |
|---|---|
| `DATABASE_URL` | `postgresql://abhay:abhay@127.0.0.1:5433/abhay`. Only this computer can connect. |
| `AI_API_KEY` | A key from the [Claude Console](https://platform.claude.com/) or from [Google AI Studio](https://aistudio.google.com/apikey). It must belong to the company of the model. Requests can be charged to that account. |
| `AI_MODEL` | For Claude, for example `claude-opus-5-6`. This model needs 30-day data retention at the provider. For Gemini, for example `gemini-3.8-flash`. A name that starts with `gemini-` uses Google, every other name uses Anthropic. |
| `GITHUB_TOKEN` | Needed only for pull requests. |

**Free Gemini keys:** some Gemini models can be used free of charge, within limits. Google may then use what you send to improve its products, and people may read it. Use a free key only for public or test projects.

For `GITHUB_TOKEN`, create a fine-grained token on GitHub. Select only the repositories you want to use, and allow Contents (read and write) and Pull requests (read and write).

The limits for time, memory and size are in `packages/core/src/limits.ts`. To change one, put `ABHAY_` before its name, for example `ABHAY_MEMORY_MB=4096`.

`PORT` changes the port of the web app. `npm run images` downloads the container images before the first scan.

## First steps

1. Run `npm install`, `npm run database` and `npm start`.
2. Open <http://127.0.0.1:3000> and choose **Open the sample project**.
3. Open a finding and read what the scanner found.
4. Choose **Explain and propose a fix**. The page first says what is sent to the AI provider.
5. Read the change. Approve it, reject it or ask for a different one.
6. Choose **Test the change** and look at each check.
7. For your own repository, you can then open a pull request. Review and merge it on GitHub.

## Problems

| Problem | What to do |
|---|---|
| The database could not be reached | Run `npm run database` |
| A job stays at "waiting to start" | Check that the worker is running and read its messages |
| Another worker is already running | Stop the other one. Only one worker can use a database |
| Packages were not checked | Add a lockfile to the project, or check that this computer can reach `api.osv.dev` |
| Docker errors | Check that `docker ps` works without `sudo` |
| A setting is missing | Add it to `.env` and start Abhay again |

## After an update

Run `npm install`, `npm run database` and `npm start` again. The second command also updates the tables.

## Remove everything

Delete your projects in the web app first. Then run `docker compose down --volumes`, which deletes the database, and delete this folder.
