# po-api

A small Cloudflare Worker with two jobs for progressiveoverflow.com. It polls a curated list of
public tech-event feeds (Meetup/Luma iCal + the Snowflake Bevy JSON API), normalizes them to the
`EventsFeed` contract in `src/contract.ts`, and serves them with CORS. It also serves the
interview directory under `/interviews/`: the lookup that turns an interview code into the
record the browser needs, stored in Workers KV.

Self-contained toolchain: everything below runs inside `worker/`, with its own
`package.json`/`package-lock.json`, independent of the Angular app at the repo root. Node 26
is required (Homebrew's default `node` on a Mac).

## Local development

```sh
cd worker
npm install
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run dev          # wrangler dev, defaults to http://localhost:8787
```

`wrangler dev` fetches the real upstream feeds (no live-data mocking), so the first request
after startup takes a couple of seconds while all 5 sources are polled concurrently; after
that the in-memory 5-minute memo in `src/index.ts` answers instantly.

`/interviews/` uses a local KV store under `worker/.wrangler/state`, so codes prepared against
`wrangler dev` exist only on this machine. Rate limiting is simulated locally from the `[[ratelimits]]` bindings.

## One-time Cloudflare setup (before the first deploy)

1. Create a free Cloudflare account (or use an existing one) and copy its **Account ID** from
   the dashboard sidebar.
2. Create an API token: **My Profile → API Tokens → Create Token**, using the **"Edit
   Cloudflare Workers"** template.
3. In this GitHub repo's **Settings → Secrets and variables → Actions**, add:
   - `CLOUDFLARE_API_TOKEN` — the token from step 2
   - `CLOUDFLARE_ACCOUNT_ID` — the account ID from step 1
4. Create the KV namespace: `npx wrangler login`, then `npx wrangler kv namespace create
   INTERVIEWS`, and paste the printed id over `REPLACE_WITH_KV_NAMESPACE_ID` in `wrangler.toml`.
   The API token must include **Workers KV Storage: Edit**.
5. Trigger the first deploy either by pushing a change under `worker/**` to `main`, or via
   **Actions → Deploy events worker → Run workflow** (workflow_dispatch). Alternatively,
   deploy locally once with `npx wrangler login && npx wrangler deploy`.
6. The resulting URL, `https://po-api.<your-subdomain>.workers.dev/`, goes into
   `WORKER_API_URL` in `src/app/core/data/site-links.ts` (Angular app, not this directory). Set
   `INTERVIEW_CODES_ENABLED` to true in the same edit.

### Optional: a custom domain

Only if progressiveoverflow.com's DNS is already on Cloudflare. Uncomment the `[[routes]]`
block in `wrangler.toml`, point `pattern` at a subdomain of your choosing (e.g.
`events-api.progressiveoverflow.com/*`), and add a DNS record for that hostname set to
**DNS only** (grey cloud) so it doesn't proxy through Cloudflare's CDN in a way that fights
GitHub Pages' own DNS records for the apex/`www` hostnames.

## Interview directory

`src/interviews/` serves `GET /interviews/c/{id}`, and `GET`, `PUT` and `DELETE /interviews/i/{id}`.
The wire types are in `src/interviews/contract.ts`, mirrored byte for byte in the Angular app's
`directory-contract.ts`.

The browser encrypts the interviewer's key and the problem before sending them, so the interviewer
record is ciphertext. The candidate record holds the interview's public key in the clear. Records
expire 180 days after the last save.

Rate limiting is on: the two `[[ratelimits]]` blocks in `wrangler.toml` are required, and a request
gets a 503 when a binding is missing.

## GitHub sign-in

`src/auth/` serves two routes, `src/pattern-sense/` one, `src/practice/` four, `src/prior/` one, `src/onboard/` two and `src/engine/` one, for the site's GitHub sign-in and saves:

- `src/auth/`: `POST /auth/token` swaps GitHub's one-time login code for a token and returns your GitHub login.
- `src/auth/`: `POST /auth/refresh` swaps a refresh token for a new token.
- `src/pattern-sense/`: `POST /pattern-sense/save` writes `dashboard/pattern_sense_results/<YYYYMMDD>.json` to a repo you own.
- `src/practice/`: `POST /practice/save` writes an attempt to `dsa/attempts/<YYYYMMDD>/` in a repo you own.
- `src/practice/`: `POST /practice/latest` returns your newest saved attempt for a problem.
- `src/practice/`: `GET /practice/tier`: the signed-in login's tier, `free` or `pro`.
- `src/practice/`: `POST /practice/grade`: Pro only; Claude reads a passing solution's time and space and the stated why.
- `src/prior/`: `POST /prior/save` writes `docs/foundations/dsa/mastery/prior.yml`, the problems you solved before, to a repo you own.
- `src/onboard/`: `POST /onboard/dsa` creates your `cse-progress` repo from the cse-coach template, or adopts the one you already have.
- `src/onboard/`: `POST /onboard/intake` takes `{name, target, timezone, startDate}` and an optional `prior` (problem numbers), writes `prior.yml` first when `prior` has any, then `intake.yml` to your `cse-progress` repo; it answers 409 `already-onboarded` once `cse.config.yml` exists.
- `src/engine/`: `POST /engine/weekly-build` takes `{owner, repo}` (and an optional `rebuildWeek`, a Monday `YYYY-MM-DD`, passed to the workflow as the `rebuild_week` input; 400 `invalid-request` otherwise), enables the repo's `weekly-build.yml` workflow and dispatches it on `main` (202 `{status: 'dispatched'}`); refuses 409 `no-config` when the repo has no `cse.config.yml`.
- `POST /engine/approve-week` takes `{owner, repo, weekOf}` (a Monday, `YYYY-MM-DD`) and removes the `<!-- status: draft -->` line from that week's schedule file in one commit (200 `{status: 'approved'}`); refuses 400 `invalid-request` for a `weekOf` that is not a Monday, 404 `no-week` when the file is missing, 409 `not-draft` when it has no marker line.
- `POST /engine/update`: brings the learner's repo up to the current cse-coach engine (one commit; edited files are kept).

Only the origins in `ALLOWED_ORIGINS` (a `[vars]` entry in `wrangler.toml`) are served.

Setup:

1. Register a GitHub App (Settings → Developer settings → GitHub Apps → New GitHub App):
   - Visibility: public, so other cse-coach users can give it permission on their own repos.
   - Repository permissions: Contents → Read and write; Actions → Read and write (needed by `/engine/weekly-build`). Workflows → Read and write (needed by `/engine/update` for `.github/workflows/*`). Other permissions: Repository creation. Every other permission off.
   - Callback URL: `https://progressiveoverflow.com/auth/callback` (plus `http://localhost:4200/auth/callback` for local dev)
   - Setup URL: `https://progressiveoverflow.com/start?resume=1`, with "Redirect on update" on.
   - "Request user authorization (OAuth) during installation": off.
   - "Expire user authorization tokens": on.
   - Webhook: off.

   After creating it, note the Client ID and the app slug (the last part of the app's public URL), and generate a client secret.
2. Give the app permission on your own `cse-progress` repo only: on the app's page, choose "Only select repositories" and pick it.
3. In `worker/`: put the Client ID in `wrangler.toml` as `GITHUB_CLIENT_ID`, run `npx wrangler secret put GITHUB_CLIENT_SECRET` and paste the client secret, then run `npx wrangler deploy`.
4. Fill `PATTERN_SENSE_GITHUB_APP` in `src/app/core/data/site-links.ts` with the `clientId` and `appSlug`. The Sign in and Save buttons stay hidden until both are real values.

The `TEMPLATE_OWNER` and `TEMPLATE_REPO` entries in `[vars]` name the template repo for `/onboard/dsa`. Mark that repo as a template on GitHub. While it is private, only its collaborators can create a repo from it.

## Coach

`src/coach/` serves four routes for the owner's study coach, and `coach/` is the container image they forward to:

- `POST /coach/message`: streams one coached turn as server-sent events.
- `POST /coach/interrupt`: stops the running turn.
- `POST /coach/wake`: starts the container before the first message.
- `GET /coach/status`: reports whether the container is awake, and never starts it.

Only the GitHub login in `OWNER_LOGIN` (a `[vars]` entry in `wrangler.coach.toml`) is served.

One-time steps for the owner:

1. Upgrade the Cloudflare account to Workers Paid, which Containers require.
2. In `worker/`, run `npx wrangler secret put ANTHROPIC_API_KEY` and paste the key.
3. Set the `COACH_ENABLED` repository variable to `true`, then run the `coach-deploy.yml` workflow.

**One-way door.** Once a `coach-deploy.yml` run registers the `CoachContainer` Durable Object migration, a deploy of the base `wrangler.toml` would drop the class. From then on `worker.yml` must deploy the coach config: keep the `COACH_ENABLED` repository variable set to `true`.

The container keeps the owner's GitHub token in a 0600 credential file. The agent's Bash could read it; that is acceptable for an owner-only service.

Local dev uses Podman, not Docker. One time, run `podman machine init`. Then run `podman machine start`. Before `npx wrangler dev --config wrangler.coach.toml`, set `WRANGLER_DOCKER_BIN` to `<repo>\worker\scripts\podman-for-wrangler.cmd`. The wrapper drops build flags Podman does not support. Also set `DOCKER_HOST` to the machine's socket. Read it from `podman machine inspect`, under `ConnectionInfo.PodmanPipe` or `ConnectionInfo.PodmanSocket`.

## Diary

`src/diary/` serves a password-protected diary, a view log and an encrypted backup. Entries live in KV under `diary:entry:` and never in this repo.

| Route | Who | Does |
|---|---|---|
| `POST /diary/unlock` | the password | Returns `{ visitId, entries }`, newest first. Logs no view. Five wrong tries a minute per IP (`DIARY_ATTEMPTS`). |
| `POST /diary/seen` | a visitId | Logs one view per entry opened: time, place, device and the entry. Thirty a minute per IP (`DIARY_SEEN`). A visit older than 12 hours is refused. |
| `GET /diary/entries` | `OWNER_LOGIN` | The entries, with no password and no view logged. |
| `POST /diary/entries`, `PUT` or `DELETE /diary/entries/<id>` | `OWNER_LOGIN` | Create, update or delete one entry, then back up. |
| `GET /diary/views` | `OWNER_LOGIN` | The logged views, newest first, and the last backup time. |

A view holds the time, city, country, a device label and the ids of the entries read. It never holds the IP or the raw user agent.

Secrets, set in `worker/` with `npx wrangler secret put <name>`:

- `DIARY_PASSWORD`: the shared reading password.
- `DIARY_BACKUP_KEY`: 32 random bytes, base64. Generate with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` and keep a copy in a password manager. Without it a backup cannot be read.
- `DIARY_BACKUP_TOKEN`: a fine-grained GitHub token with Contents read/write on the backup repo only.

**Backup.** After each write, and from a daily cron (`[triggers]`), `backupDiary` hashes the entries. When the hash differs from `diary:backup`, it encrypts them with AES-256-GCM and commits `diary.enc` to the private repo named by `DIARY_BACKUP_REPO`. Only a successful commit updates `diary:backup`, so a failed run retries on the next one.

**Restore.** Download `diary.enc`, then run from `worker/`, with the key in the environment:

- `DIARY_BACKUP_KEY=… node scripts/diary-restore.mjs diary.enc --list` prints each entry's date and title.
- `… --out entries.json` writes the decrypted entries.
- `… --put` writes them back to KV through a temp file that is deleted afterwards.

For local dev, put `DIARY_PASSWORD` and a throwaway `DIARY_BACKUP_KEY` in `worker/.dev.vars`, which git ignores. With no token, the backup logs and skips.

## Source list

`src/sources.ts` is the one curated list of feeds; the Angular app never duplicates it — it
renders whatever chips `EventsFeed.sources` reports at request time. See the repo-root
`CLAUDE.md` "Events" section for where each source came from and any known data-quality caveat.
