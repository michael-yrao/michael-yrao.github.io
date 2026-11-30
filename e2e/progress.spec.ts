import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

// The progress board rendered from REAL exporter output, at pinned instants.
//
// Two fixtures, the same instant table run against each:
//   e2e/fixtures/demo-v0.12.1/ (cse-coach VERSION 0.12.1): baked `schedule`, `onSchedule`, `streak.current`.
//   e2e/fixtures/demo-v0.15.0/ (cse-coach VERSION 0.15.0): none of those baked; the site derives them
//   from the `streak` facts (run, lastStudyDay, freezes, ...) plus `weeks` / `weekStarts`.
// Each is rebuilt, from a checkout of its own cse-coach version, with
//   python <cse-coach>/scripts/demo/make_demo_repo.py --out <scratch dir> --seed 7 --today 2026-11-29
// (v0.12.1 and v0.15.0 use the same command; that run also runs gamify.py in the tree), then copy these
// four files from <scratch dir>/dashboard/ into the fixture's directory:
//   manifest.json  progress-summary.json  progress.json  schedule-history.json
// Two runs with the same seed and --today are byte-identical.
//
// Expected streak, v0.12.1 (derivation): progress-summary.json streak is current 138, lastStudyDay
// 2026-11-28, freezes bank 2. The board spends the days strictly between lastStudyDay and the SESSION
// day against the bank (live-streak.ts). Session day Nov 29 -> 0 missed -> 138. Session day Nov 30 -> 1
// missed (Nov 29) <= bank 2 -> still live, 138. So all three instants read 138.
//
// Expected streak, v0.15.0 (derivation): progress-summary.json streak has no `current`; it has run 138,
// lastStudyDay 2026-11-28, freezes bank 2. live-streak.ts reads `run` where v0.12.1 read `current`, and
// spends the same trailing misses against the bank: Nov 29 -> 0 missed, Nov 30 -> 1 missed (Nov 29)
// <= bank 2 -> still live. So all three instants read 138.
//
// Intended behaviour: the session day rolls over at 05:00 local time, everywhere.

const LOCAL_HOSTNAME = 'localhost';
const FIXTURES_DIR = join(__dirname, 'fixtures');
const DEMO_SLUG = 'michael-yrao/progressive-overflow-demo';
const TIMEZONE = 'America/New_York';
const GITHUB_API_HOST = 'api.github.com';
const GITHUB_RAW_HOST = 'raw.githubusercontent.com';
const DASHBOARD_PREFIX = 'dashboard/';
const STREAK = '138';

const INSTANTS = [
  { name: 'Sun 23:30', at: '2026-11-29T23:30:00-05:00', dayButton: 'Sun 29' },
  { name: 'Mon 00:30 (before rollover)', at: '2026-11-30T00:30:00-05:00', dayButton: 'Sun 29' },
  { name: 'Mon 05:30 (after rollover)', at: '2026-11-30T05:30:00-05:00', dayButton: 'Mon 30' },
] as const;

const FIXTURES = [
  { dir: 'demo-v0.12.1', streak: STREAK },
  { dir: 'demo-v0.15.0', streak: STREAK },
] as const;

/** The fixture file a request names, or null: Contents API `/repos/o/r/contents/<file>` or raw `/o/r/<branch>/<file>`. */
function fixtureFileFor(url: URL): string | null {
  const path = decodeURIComponent(url.pathname);
  const index = path.indexOf(DASHBOARD_PREFIX);
  if (index < 0) return null;
  if (url.hostname === GITHUB_API_HOST && !path.includes(`/${DEMO_SLUG}/contents/`)) return null;
  if (url.hostname === GITHUB_RAW_HOST && !path.startsWith(`/${DEMO_SLUG}/`)) return null;
  return path.slice(index + DASHBOARD_PREFIX.length);
}

test.use({ timezoneId: TIMEZONE });

for (const fixture of FIXTURES) {
  test.describe(fixture.dir, () => {
    test.beforeEach(async ({ page }) => {
      await page.route(
        (url) => url.hostname !== LOCAL_HOSTNAME,
        (route) => {
          const file = fixtureFileFor(new URL(route.request().url()));
          if (file === null) return route.abort();
          let body: string;
          try {
            body = readFileSync(join(FIXTURES_DIR, fixture.dir, file), 'utf8');
          } catch {
            return route.fulfill({
              status: 404,
              headers: { 'access-control-allow-origin': '*' },
              body: '{}',
            });
          }
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { 'access-control-allow-origin': '*' },
            body,
          });
        },
      );
    });

    for (const instant of INSTANTS) {
      test(`board at ${instant.name} shows ${instant.dayButton} and a ${fixture.streak}-day streak`, async ({
        page,
      }) => {
        await page.clock.setFixedTime(new Date(instant.at));
        await page.goto(`/?repo=${DEMO_SLUG}`);

        await expect(page.locator('.hero__num')).toHaveText(fixture.streak);
        await expect(page.locator('.today-board__day-btn--today')).toHaveText(instant.dayButton);
      });
    }
  });
}
