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

## Letters

`src/letters/` serves private two-person letters: `/letter` on the site. Each pair of accounts is a
correspondence; both people read every sent letter in it, and nobody else can. Letters live in the
D1 database bound as `LETTERS` (`migrations/` holds its schema), never in this repo or in KV.

**Who is who.** An account is a handle (the URL segment, `/letter/<handle>`), a display name and its
ways in: passkeys, a Google account (`google_sub`, migration 0004), and for `OWNER_LOGIN` alone a
GitHub login. The owner's account is made on its first GitHub sign-in, which the site carries over
from its own GitHub sign-in (the letters pages offer no GitHub button). Everyone else joins through a
"write with me" invite and chooses their own name and handle there. A way in is added only while
signed in with another, and accounts are never matched by email. Sign-in returns a letters
session: a random bearer token whose SHA-256 hash is a row in `sessions` (30 days; sign-out deletes
it). The site keeps it in localStorage, because the site and the Worker are cross-site and Safari
drops third-party cookies.

| Route | Who | Does |
|---|---|---|
| `POST /letters/session/github` | a GitHub token | A letters session for `OWNER_LOGIN` (made on first sign-in); any other login is refused `403 no-account`, even with invites open. |
| `POST /letters/google/options` | anyone | A nonce for one Google sign-in, good once, for 30 minutes (the button holds it from page load). `503 google-off` while `GOOGLE_CLIENT_ID` is empty. |
| `POST /letters/session/google` `{challengeId, credential}` | a Google ID token | A letters session for the account that uses that Google account; `403 no-account` otherwise, since Google never makes an account here. |
| `PUT` or `DELETE /letters/me/google` | a session | Adds Google to your account (`409 google-taken` when another account uses it), or takes it off (`409 last-way-in` while it is your only way in). |
| `POST /letters/passkey/options`, `POST /letters/passkey/verify` | anyone | Passkey sign-in (discoverable credential, user verification required). The challenge is single use and lasts 5 minutes. |
| `POST /letters/invites` | a session | An invite link token, shown once (only its hash is stored), single use, 7 days. `correspond` ("write with me", with an optional suggested name) needs the owner while `LETTERS_OPEN_INVITES` is `"false"`; `add-device` works for your own account, or for anyone's when you are the owner (account recovery). |
| `GET /letters/invite/<token>`, `POST …/register-options`, `POST …/redeem` | the link | Preview, then: signed in, redeem with no body to accept as yourself (two people already paired just use it up); signed out and new, `register-options` with `{displayName, handle}` (bound to the challenge, `409 handle-taken`) and redeem with the passkey; or redeem with `{google, displayName?, handle?}`, where a Google account that already opens letters accepts as that account and a new one makes an account under the name and handle. |
| `GET /letters/me`, `POST /letters/session/signout[?all=1]` | a session | Who you are; sign out here or everywhere. |
| `PUT /letters/me` `{ink}` | a session | The ink you write in from now on (one of the contract's `LETTER_INKS`, or `null` for the one picked for you). Letters already sent keep theirs. |
| `GET /letters/correspondences` | a session | Your pairs, with letter and unread counts and the envelope you chose for each. |
| `PUT /letters/with/<handle>/envelope` `{envelope}` | a member of the pair | The envelope (`LETTER_ENVELOPES`, or `null`) you keep this person's letters in. Only you see it. |
| `GET /letters/with/<handle>` | a member of the pair | The pair's sent letters plus your own drafts. |
| `POST /letters/with/<handle>/drafts`, `PUT` or `DELETE /letters/drafts/<id>` | the draft's author | Write, edit or discard a draft. |
| `POST /letters/drafts/<id>/send` | the draft's author | Checks the optional name, the time zone and the quotes, then sends, stamping the ink and the writer's date (the Worker's clock in the writer's zone), and a dated name when it has none. A sent letter never changes. |
| `POST /letters/letters/<id>/read` | the recipient | Marks the letter read. |

A letter or pair you are not part of answers **404, never 403**, so a stranger cannot learn that it
exists. Auth routes allow 10 tries a minute per IP (`LETTERS_AUTH`), writes 30 (`LETTERS_WRITES`); a
missing binding fails closed with 503.

**Names.** A name (the title) is optional, but every sent letter has one: a letter sent without a
name is given a dated name at send, the writer's date and which letter of that date it is in the pair,
both people's counted: `2026.01.02-1`, `2026.01.02-2`. The site reads it out ("the second letter of
January 2"); quotes and links use it as is. A letter is found by its name: its link is
`/letter/<handle>/<slug>` and quotes cite it. `letterSlug` in the contract makes the reference (case,
punctuation and accent encoding don't count). The send body `{ timeZone }` is the writer's IANA time
zone, as the browser reports it (else `422 bad-time-zone`, a bare offset like `+05:00` included; no body
means UTC). The Worker dates the letter by its own clock in that zone, never the device's, and keeps the
date in `written_on` (migration 0003), which heads the letter and gives the next dated name its number.
The zone is sealed with the name and body, not stored in a column, and the site shows the sealing time
under the date by the writer's clock, naming the writer's zone (`Eastern Time`) only to a reader in
another. Sending refuses `422 bad-name` (square brackets, a line break, or no letter or digit),
`long-name` (over 120 characters), `dated-name` (a typed name in the dated form, which could take a
slot from a letter of that date sent later) and `409 name-taken`. Names are sealed with the body, so
uniqueness is held by `name_key`, an HMAC of the pair id and the slug under a key derived (HKDF) from
`LETTERS_KEY`, with a UNIQUE index: it shows that two letters of one pair share a name, never the name.
A dated send that loses a race for a number takes the next (`409 try-again` after 20 in a row).
Rotating `LETTERS_KEY` means recomputing it. The `number` column stays, for order only.

**Quotes.** A paragraph whose every line starts with `>` is a quote, and `> [name]` cites the pair's
letter of that name. On send, each cited quote must be a passage of that letter, compared as rendered
(markers, emphasis and line breaks aside), or the send is refused with `422 bad-quote` naming it.
Because sent letters, names included, never change, a quote stays true.

**Inks and envelopes.** `pairInks` in the contract gives a pair its two inks, the same on both sides:
a chosen ink wins, and someone who hasn't chosen gets one from their handle, moved along when it would
match the other person's. Each letter is stamped at send with its writer's ink in the pair, so a later
change of pen recolours nothing already sent. An envelope is one row of `envelopes` per person per pair.

**At rest.** Each letter's title and body are sealed together with AES-256-GCM under `LETTERS_KEY`;
D1 holds only ciphertext. The Worker can decrypt, so the operator could too: this protects against a
leaked database or backup, not against the operator.

**Google ID tokens** are checked in `src/letters/google.ts` with no Google library: RS256 against
Google's published keys (fetched from `www.googleapis.com/oauth2/v3/certs` and kept for their
max-age), issuer `accounts.google.com`, audience `GOOGLE_CLIENT_ID`, unexpired (a minute's clock
skew either way), and the nonce of a challenge the Worker issued, used up on the spot. Only `sub` is
kept; the token's email and name are not.

Setup, once:

1. `npx wrangler d1 create po-letters`, then put its id in `database_id` in **both** `wrangler.toml` and `wrangler.coach.toml`.
2. Secrets (`npx wrangler secret put <name>`): `LETTERS_KEY` and `LETTERS_BACKUP_KEY`, each 32 random bytes in base64 (`openssl rand -base64 32`), kept in a password manager (lose `LETTERS_KEY` and no letter can be read); `LETTERS_BACKUP_TOKEN`, a fine-grained GitHub token with Contents read/write on the backup repo only (not the diary's token).
3. Create the private repo named by `LETTERS_BACKUP_REPO`, with a first commit on `main`.
4. Google sign-in (optional; off while the client id is empty): in the Google Cloud console, make a project, set up the OAuth consent screen (External, the app's name, scopes `openid` only, which need no Google review), then Credentials → Create credentials → OAuth client ID → Web application, with the site's origin (`https://progressiveoverflow.com`, plus `http://localhost:4200` for dev) under Authorized JavaScript origins. Put the client id (it is public) in `GOOGLE_CLIENT_ID` in **both** tomls and in `GOOGLE_CLIENT_ID` in `src/app/core/data/site-links.ts`, in the same commit.

`worker.yml` runs `wrangler d1 migrations apply LETTERS --remote` before every deploy, so a new
migration file ships with the code that needs it.

**Backup.** After each send, and from the daily cron, `backupLetters` snapshots the accounts,
passkeys, pairs, envelopes and letters (sessions, invites and challenges are left out), with letters still
sealed, encrypts the snapshot under `LETTERS_BACKUP_KEY` and commits `letters.enc` to
`LETTERS_BACKUP_REPO` when it changed (the last hash is `letters:backup` in KV). Reading a letter from
a backup needs both keys.

**Restore.** Download `letters.enc`, then from `worker/`:

- `LETTERS_BACKUP_KEY=… node scripts/letters-restore.mjs letters.enc --list` prints row counts and each letter's pair, number and status (with `LETTERS_KEY=…` too, its title).
- `… --out snapshot.json` writes the snapshot; `… --sql restore.sql` writes INSERTs for an empty database, loaded with `npx wrangler d1 execute LETTERS --remote --file restore.sql`.

For local dev: `npx wrangler d1 migrations apply LETTERS --local`, and a throwaway `LETTERS_KEY` in
`worker/.dev.vars`. Passkeys work on `http://localhost:4200` (the relying party is the page's own host).

## Source list

`src/sources.ts` is the one curated list of feeds; the Angular app never duplicates it — it
renders whatever chips `EventsFeed.sources` reports at request time. See the repo-root
`CLAUDE.md` "Events" section for where each source came from and any known data-quality caveat.
