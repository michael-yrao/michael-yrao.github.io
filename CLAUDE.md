# michael-yrao.github.io — Progressive Overflow (algorithm visualizer site)

Angular app that renders step-by-step LeetCode algorithm visualizers. Each problem lives in
`src/app/algorithms/<category>/<name>.steps.ts` and exports an `AlgorithmMeta` with one or more
`SolutionVariant`s. Every variant has a `variant` id, a `generateSteps()` function, and complexity
labels — a variant's code is never stored here; it is fetched at runtime from cse-progress (see
below).

The brand kit lives in `src/assets/brand/` and the nav mark is `LogoMarkComponent`, drawn from theme
tokens.

## Source of truth: cse-progress

The canonical Python solutions and their comments live in the sibling **cse-progress** repo (formerly
named `cse-review` — old docs and paths may still say that). It sits **beside this repo**, not inside
it: locate the actual sibling checkout on the current machine rather than assuming a path — it is
machine-specific (e.g. `C:\Users\<user>\Documents\Software_Development\cse-progress\...` on Windows,
`/Users/<user>/.../cse-progress/...` on mac). The solutions live under:

```
<cse-progress>/dsa/leetcode/<category>/<number>_<name>.py
```

A variant's code is never pasted or stored in this repo. It is fetched at runtime from
cse-progress's `dashboard/showcase.json` (the gold-standard repo is hardcoded as
`GOLD_STANDARD_REPO`; `ShowcaseService` fetches it), and joined to a `SolutionVariant` by
`${lcNumber}:${variant}`. A step references source lines by content anchors —
`anchor: { match, nth?, to? }` — resolved against the fetched contract at load time, so the
visualizer always traces the live source rather than a copy that can drift out of sync. The
**pick** of which attempt/segment a showcase `key` maps to lives in cse-progress's
`dashboard/showcase.yml`, not here. (Earlier revisions of this repo stored a verbatim
`pythonCode` string per variant instead; that was retired at the Phase 2 cutover in favor of
the anchor mechanism above.)

When adding or reconstructing a visualizer:

- **Write anchors, not pasted code.** Do not invent, paraphrase, or hand-copy source into a
  `.steps.ts` file — the trace must be *derived* from the real cse-progress lines via
  `match`/`nth`/`to` anchors, and the `explanation` text must preserve the reasoning those
  comments capture. Verify every anchor resolves with (PowerShell):
  `$env:SHOWCASE_JSON = '<path to a fetched dashboard/showcase.json>'; npm run check:groundedness`.
  CI fetches the live contract and runs the same check on every push; a daily workflow
  re-checks it independently, since cse-progress can change out from under this repo.
- **If cse-progress has multiple solution methods for a problem, the visualizer must offer the
  corresponding multiple `SolutionVariant`s** (e.g. 261 Graph Valid Tree has both a DFS and a
  Union Find method, so its meta should expose both). Dated re-practice methods
  (e.g. `validTree_20260619_UnionFind`) are the same approach practiced again — collapse those to one
  variant per distinct approach, using the cleanest/most-commented instance.
- If a solution is missing from cse-progress, ask before writing one from scratch.
- The end-to-end procedure — the practice spec in cse-progress and this site's solution — is `<cse-progress>/.claude/skills/practice-problem/SKILL.md`.

## Visualizer quality bar

A visualizer must read like a true step-by-step for someone new to the problem:
push a step for **every loop iteration and every recursion call** (including inner/nested loops,
base cases, and returns) — never collapse a loop into a single summary step. Log every relevant
variable in each step's `variables` / `state.counters`. No `generateSteps` may return `[]`.

## Wiring a new visualizer

A `.steps.ts` file is not picked up automatically. To register it, edit
`src/app/core/data/algorithms.data.ts`:

1. `import { <name>Meta } from '../../algorithms/<category>/<name>.steps';`
2. Add `<name>Meta` to the matching category's array.

## Self-reflection: lessons for future agents (what to do / not do)

Recorded from real mistakes. Read before answering "what's been visualized / what's left / how many problems."

**DON'T**

- **Don't trust memory or docs for counts and structure — they go stale.** In one session, project memory claimed "8 step generators" when there were **85**, and pointed at the old `data_structure_algorithms/2026_leetcode/` path *after* cse-progress had restructured to `dsa/leetcode/`. Verify against the live filesystem every time.
- **Don't run coverage analysis from a git worktree of cse-progress.** A worktree branched before a restructure still shows the **old** directory layout and yields confidently wrong answers. Always resolve against the **primary cse-progress checkout on `main`**.
- **Don't hardcode the sibling path.** The cse-progress path is machine-specific. Locate the actual sibling dir on the current machine; don't assume a path written in these docs.
- **Don't eyeball or subtract counts to produce a list.** "85 − 68 = 17 extra" is not an answer. Do a rigorous set diff by LeetCode **number**.
- **Don't match problems by slug/name.** Match by **LeetCode number** — names drift and legacy files are mislabeled (Design Twitter is **355**, but an old file was named `_335_`).

**DO**

- **Treat `cse-progress/docs/foundations/dsa/mastery/dsa_progress.md` as the authoritative "what's completed" record** — problem count, solution count (method variants included), and per-problem comfort (🏆/🟢/🟡/🔴). Its header stat line is the ground truth.
- **Compute viz coverage as a set diff:** extract `lcNumber` from every `src/app/algorithms/**/*.steps.ts`, extract leading numbers from `cse-progress/dsa/leetcode/**/*.py`, and `comm` the two sorted-unique lists. Report the direction asked (gaps vs. extras) explicitly.
- **Triangulate before reporting "done."** The file count, the mastery tracker, and the viz `lcNumber` set should agree; if they don't, find out why before answering.

## Testing gotchas

The app and its tests run **zoneless** — no zone.js is loaded and `main.ts` provides
`provideZonelessChangeDetection()` — so `fakeAsync`/`tick()` don't exist here. For a test that needs
to control WHEN an HTTP response resolves (e.g. to catch a signal-effect loop that only manifests
while a request is still pending), use a never-emitting Observable (`new Observable(() => {})`) — see
`progress-page.component.spec.ts`'s effect-loop regression test for the pattern. Wait for an async
signal update with `await fixture.whenStable()`; where the code under test has a bare `await` on a
promise Angular doesn't track, `whenStable()` won't wait for it, so flush first with
`await new Promise((resolve) => setTimeout(resolve))` (one task-queue turn, not a microtask), as
`interview-prepare.component.spec.ts` does. A synchronous `of()` mock is fine for ordinary "does it
render" assertions; it's specifically wrong for timing-sensitive ones, since it resolves before an
effect ever gets a chance to re-run.

## Deploy

`main` is source and is deployed automatically by
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on every push: GitHub Actions
builds the app, then publishes it to GitHub Pages (Settings → Pages → Source: **GitHub Actions**).
There is no working-tree/manual step — a push to `main` is the deploy. The custom domain
(**progressiveoverflow.com**) is preserved because `src/CNAME` is copied into the build output via
`angular.json` `assets`.

## Events

**Unlinked since 2026-10-09** (no route, no nav entry, no sitemap entry, no title description): the feeds held too few events to justify a page. The feature code under `src/app/features/events/`, `EventsService`, the contract mirror and the worker are kept as-is; re-linking means restoring the `events` route in `app.routes.ts`, the footer or bar link in `app.component.html`, the `events` entry in `app-title.strategy.ts` and `'/events'` in `scripts/gen-sitemap.mjs`.

The Events page's data comes from a separate Cloudflare Worker in [`worker/`](worker/) — a
self-contained toolchain (own `package.json`, own `node_modules`, own `tsconfig.json`), **not**
part of the Angular app's build or its `npm ci` at the repo root. It fetches a curated list of
public tech-event feeds, normalizes them to a JSON contract, and serves them with CORS. The worker
(`po-api`) also serves the `/interviews/` directory; routes are in `worker/README.md` "Interview
directory".

- **Source list**: [`worker/src/sources.ts`](worker/src/sources.ts) is the ONE place the feed
  URLs live. The Angular app never duplicates this list; it renders whatever chips
  `EventsFeed.sources` reports in the served payload.
- **Contract**: [`worker/src/contract.ts`](worker/src/contract.ts) defines `EventsFeed`/
  `TechEvent`/`EventSource`. The Angular model (`src/app/core/models/events.model.ts`) carries
  the identical block byte-for-byte — a change to one must land in both, in the same edit.
  [`worker/src/interviews/contract.ts`](worker/src/interviews/contract.ts) is likewise mirrored
  byte-for-byte in `src/app/features/interview/directory/directory-contract.ts` — a change to one
  must land in both, in the same edit.
- **The app's API URL**: `WORKER_API_URL` in `src/app/core/data/site-links.ts` points at the
  deployed worker's `https://po-api.<subdomain>.workers.dev/` URL (or a custom domain, if
  one is set up — see `worker/README.md`); `EVENTS_API_URL` is derived from it.
- **The feed flag**: `EVENTS_FEED_ENABLED` in `site-links.ts` gates the page — while it's
  `false` the Events page shows a "coming soon" card and never calls `EVENTS_API_URL`. It
  flips to `true` in the SAME edit that replaces the placeholder URL, after the worker's
  first deploy. `INTERVIEW_CODES_ENABLED` sits next to it and gates the interview directory: it is on in a dev
  build and off in production until the worker is deployed; while off, an interview code works only
  in the browser that created it.
- **Deploy is separate from the site's.** The worker deploys via
  [`.github/workflows/worker.yml`](.github/workflows/worker.yml), which only runs when
  `worker/**` changes, and pushes to Cloudflare Workers (via `wrangler deploy`), not GitHub
  Pages. `deploy.yml` (the Angular site) is untouched by and unaware of the worker.
- **Secrets**: the worker's deploy needs repo secrets `CLOUDFLARE_API_TOKEN` and
  `CLOUDFLARE_ACCOUNT_ID` (Settings → Secrets and variables → Actions) — one-time setup, see
  `worker/README.md`.
- **Area precedence** (`classifyArea` in `worker/src/normalize.ts`, decided 2026-09-26): first
  match wins — a source's area pin, then an online keyword/Bevy "Virtual", then New York named
  in the location or summary (or a Bevy `/new-york/` chapter), then an empty or URL-shaped
  location counts as online, else other.

## Progress feature

The Progress page renders the honest-progress contract emitted by `cse-progress/scripts/gamify.py`:
`dashboard/progress-summary.json` + `dashboard/progress.json` (older checkouts fall back to the
repo-root `progress-summary.json`/`progress.json`). `ProgressService` (`core/services/progress.service.ts`)
fetches each file from the GitHub Contents API (`Accept: application/vnd.github.raw`, cache
max-age 60 so the Refresh button actually returns current data) and falls back to
raw.githubusercontent.com only when the API 403s (its anonymous rate limit). `DEFAULT_REPO` in
that same file is the site author's own `cse-progress` checkout, shown when the viewer supplies no
`?repo=` query param. A viewer points the page at their own log with `?repo=owner/name`, optionally
`@branch` (`ProgressService.parseRepo` validates the slug and rejects anything else). The
header slug link has a *change* control that reveals the `?repo=` picker.

Tab order is fixed: **Overview · Mastery · Recognition · Problems · Activity**. On the Overview
tab's schedule board (the today-board component), consecutive items with `kind: 'complexity'` are
a single re-ask block and must render as **one** "Complexity gate" row, not one row per item —
collapsing them is a rendering rule, not a contract change. (The Problems tab lists tracker
problems, which never carry `kind`.) The muted `</>` glyph next to a problem's title is the
learner's own solution walkthrough; it is never labelled "Visualize" (that language overstates
what a personal practice write-up is). The leading status badge slot is `</>` when an on-site
walkthrough exists; otherwise, when the contract carries `file`, the same badge's `✓`/`○` links
to the learner's own solution file on GitHub instead (board: done/not done; Problems tab: clean
🟢/🎓/🏆 vs in progress), built by `fileUrl` from the contract's additive `file` path in the
repo/branch the page is rendering (`?repo=` aware, never the gold standard). With neither a
walkthrough nor a `file`, the board shows a plain `✓`/`○` and the Problems tab an empty spacer.

The Achievements card was removed 2026-10-26 — the contract still emits `badges`; the site ignores
it. The Trophy case card was removed Sep 26, 2026 — the contract still emits `trophyCase`; the site
ignores it.

## Letters

`/letter` (site: `src/app/features/letters/`; Worker: `worker/src/letters/`, setup and routes in
`worker/README.md` "Letters") is private two-person correspondence: one "write with me" invite link,
then a passkey or Google for correspondents (GitHub for the owner only, carried over from the site's sign-in), D1 (`LETTERS` binding) as the store, letters sealed with
AES-256-GCM at rest, an encrypted snapshot in a private backup repo. Rules that hold it together:

- `worker/src/letters/contract.ts` is mirrored byte-for-byte in `src/app/features/letters/letters-contract.ts`; change both in the same edit (`npm run check:contract-mirror`).
- The schema is `worker/migrations/NNNN_*.sql`. Never edit a migration that has shipped; add the next number. `worker.yml` applies migrations before each deploy, and the specs run every migration on node:sqlite (`worker/src/letters/testing/d1-fake.ts`), so a spec failure there is a real SQL failure.
- A sent letter never changes, and that is what makes quotes honest: the Worker refuses a `> [name]` quote that isn't a passage of the pair's letter of that name. Don't add editing of sent letters (their names included) without redesigning quotes.
- A letter is referred to by its name, never its number: links end in `letterSlug(name)` and quotes cite `[name]`. A name is optional to type: one sent without is given `datedName(writtenOn, n)`, e.g. `2026.01.02-2` (the writer's date, the Worker's clock in the time zone the page sends at sealing, then the pair's nth letter of that date, both people counted; the zone is sealed with the letter and heads it with the writer's time), and a typed name in that form is refused (`dated-name`), so the shape alone marks a dated name; the site reads it out with `letterWords` ("the second letter of January 2"). Names are unique per pair by slug, held by the `name_key` HMAC column (names are sealed). `number` stays for ordering only; don't show it.
- A letter or pair the caller isn't in answers 404, never 403. Every letter query in `store.ts` is scoped to the caller's pairs; keep it that way.
- `LETTERS_OPEN_INVITES` (wrangler vars) is the switch from owner-only invites to anyone inviting. It is `"false"` until the owner decides otherwise.
- An invite never makes a second account: someone signed in accepts as themselves, and a Google account that already opens letters accepts as that account. A way in (passkey, Google) is added only while signed in, and accounts are never matched by email; only Google's `sub` is stored. `GOOGLE_CLIENT_ID` lives in both tomls and in `site-links.ts`; change them together.
- The site's markup parser is shared (`src/app/shared/markup/blocks.ts`); quotes are opt-in (`{ quotes: true }`), off for the diary.
- Letters are their own world so they can move off this site: `app.component` hides the site bar and footer on `/letter*`, every page sits inside `LettersDeskComponent` (fonts, colours, the signed-in bar), and `_letters.scss` reads none of the site's theme tokens. Keep new letters styling on the `--desk`/`--paper`/`--ink*` properties, not `--color-*`.
- Each person picks their ink (`PUT me`); `pairInks` in the contract decides a pair's two inks for anyone who hasn't (the same on both sides), and the Worker stamps each letter with its writer's ink at send, so a letter, and a quote of it, keeps its colour when the pen changes. Colours live on the site (`INKS`); ink names live in the contract.
- Envelopes are per person per pair (`envelopes` table, `PUT with/:handle/envelope`) and private to the chooser.

## Lint & test

`npm run lint` (ESLint via `@angular-eslint`) and `npx ng test --watch=false` (vitest) both must
pass; CI (`.github/workflows/deploy.yml`) runs both before `npm run build` on
every push.

**Before any push to `main` (a push IS the deploy), run every gate deploy.yml runs, in order:**

1. `npm run lint`: 0 errors.
2. `npx ng test --watch=false`: all pass.
3. `npx ng build`
4. `npm run e2e` (Playwright smoke on the build; `npx playwright install chromium` once). It
   checks things unit tests stub out, e.g. that `/practice/1` has an `h1` naming the problem.
5. Any manual check the plan lists (a browser look at a changed screen) is done, or the push waits
   and the report says it is not done.
6. A change to a GitHub API read (Contents, Actions, any `api.github.com` call) is checked once
   against the owner's real repo, `michael-yrao/cse-progress`, which is private: signed in and
   signed out, before it lands. Specs mock HTTP, so they cannot show a 404 on a private repo.
   (2026-11-09: the engine poll read Actions anonymously, got a 404 on every poll, and the board
   never refreshed after a build.)

A cse-progress contract change the current site can't read (a new figure kind, a new field) must
deploy here first: the content mirror publishes within a minute, and the live site rejects the
whole contract on one problem it can't parse. (2026-11-01: 84's `bars` figure reached the content
repo while the site deploy failed on step 4, and every practice page broke.)

**Run the toolchain on Node 26, the version CI uses** (`actions/setup-node` in deploy.yml); on a
Mac that is Homebrew's default `node`. Node 25+ ships its own `localStorage` global that shadows
jsdom's; `src/test-setup.ts` puts jsdom's storage back so the specs see a working `localStorage`.
Angular 22 / TypeScript 6 as of Sep 24, 2026 — `ng update` refuses a dirty working tree, so commit
first.

## VibeWise learning mode

This repo runs in VibeWise learning mode: `.vibe-wise/profile.md` is `Learning mode: active`, and the
plugin's SessionStart hook restores it when a session starts here. A session started in another repo
gets the same context from `~/.claude/hooks/vibe_wise_crossrepo.py` on its first Read or edit of a file
here. The learner owns every design decision through Build/Design checkpoints; **"Implement this step"
is the approval that releases the brief to Sonnet engineers under `~/.claude/rules/execution-workflow.md`**,
so VibeWise's "don't switch to a subagent by default" yields to that rule, as the profile's
implementation-style preference records. To pause: set `Learning mode: paused` in the profile, or say
"pause learning". `.vibe-wise/` is committed, so the mode and the learning notes carry to every clone and
every editor of this repo.
