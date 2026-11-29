import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

// The progress board rendered from REAL exporter output, at pinned instants.
//
// Fixture: e2e/fixtures/demo-v0.12.1/ (cse-coach VERSION 0.12.1), rebuilt with
//   python <cse-coach>/scripts/demo/make_demo_repo.py --out <scratch dir> --seed 7 --today 2026-11-29
// (that run also runs gamify.py in the tree), then copy these four files from <scratch dir>/dashboard/ :
//   manifest.json  progress-summary.json  progress.json  schedule-history.json
// Two runs with the same seed and --today are byte-identical.
//
// Expected streak (derivation): progress-summary.json streak is current 138, lastStudyDay 2026-11-28,
// freezes bank 2. The board spends the days strictly between lastStudyDay and the SESSION day against
// the bank (live-streak.ts). Session day Nov 29 -> 0 missed -> 138. Session day Nov 30 -> 1 missed
// (Nov 29) <= bank 2 -> still live, 138. So all three instants read 138.
//
// Intended behaviour: the session day rolls over at 05:00 local time, everywhere.

const LOCAL_HOSTNAME = 'localhost';
const FIXTURE_DIR = join(__dirname, 'fixtures', 'demo-v0.12.1');
const DEMO_SLUG = 'michael-yrao/progressive-overflow-demo';
const TIMEZONE = 'America/New_York';
const GITHUB_API_HOST = 'api.github.com';
const GITHUB_RAW_HOST = 'raw.githubusercontent.com';
const DASHBOARD_PREFIX = 'dashboard/';
const STREAK = '138';

const INSTANTS = [
  { name: 'Sun 23:30', at: '2026-11-29T23:30:00-05:00', dayButton: 'Sun 29', streak: STREAK },
  { name: 'Mon 00:30 (before rollover)', at: '2026-11-30T00:30:00-05:00', dayButton: 'Sun 29', streak: STREAK },
  { name: 'Mon 05:30 (after rollover)', at: '2026-11-30T05:30:00-05:00', dayButton: 'Mon 30', streak: STREAK },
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

test.beforeEach(async ({ page }) => {
  await page.route(
    (url) => url.hostname !== LOCAL_HOSTNAME,
    (route) => {
      const file = fixtureFileFor(new URL(route.request().url()));
      if (file === null) return route.abort();
      let body: string;
      try {
        body = readFileSync(join(FIXTURE_DIR, file), 'utf8');
      } catch {
        return route.fulfill({ status: 404, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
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
  test(`board at ${instant.name} shows ${instant.dayButton} and a ${instant.streak}-day streak`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(instant.at));
    await page.goto(`/?repo=${DEMO_SLUG}`);

    await expect(page.locator('.hero__num')).toHaveText(instant.streak);
    await expect(page.locator('.today-board__day-btn--today')).toHaveText(instant.dayButton);
  });
}
