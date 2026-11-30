import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

import { liveStreak } from '../src/app/features/progress/live-streak';
import { Streak } from '../src/app/core/models/progress.model';

const PARITY_JSON_ENV_VAR = 'STREAK_PARITY_JSON';
const SUPPORTED_SCHEMA_VERSION = 1;

interface StreakCase {
  name: string;
  t2: string;
  atT1: Streak;
  atT2: Streak;
}

/** The producer may still ship `onSchedule` cases (older engines); the site no longer reads a
 *  baked on-schedule count, so only the streak cases are checked. */
interface ParityFixture {
  schemaVersion: number;
  streak: StreakCase[];
}

/** Reads and validates the fixture the env var points at, or throws a message naming what's wrong. */
function loadFixture(path: string | undefined): ParityFixture {
  if (!path) {
    throw new Error(
      `${PARITY_JSON_ENV_VAR} is not set — point it at streak-parity.json (fetched by scripts/fetch-content.mjs).`,
    );
  }
  let fixture: ParityFixture;
  try {
    fixture = JSON.parse(readFileSync(path, 'utf-8')) as ParityFixture;
  } catch (err) {
    throw new Error(`Could not read ${PARITY_JSON_ENV_VAR} at "${path}": ${(err as Error).message}`);
  }
  if (fixture.schemaVersion !== SUPPORTED_SCHEMA_VERSION) {
    throw new Error(
      `streak-parity.json schemaVersion ${fixture.schemaVersion} is not ${SUPPORTED_SCHEMA_VERSION}.`,
    );
  }
  return fixture;
}

function streakFields(s: Streak) {
  return {
    current: s.current,
    longest: s.longest,
    freezesLeft: s.freezesLeft,
    frozenDays: s.frozenDays,
  };
}

const fixture = loadFixture(process.env[PARITY_JSON_ENV_VAR]);

describe('liveStreak matches gamify.py compute_streak', () => {
  it.each(fixture.streak.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(streakFields(liveStreak(c.atT1, c.t2))).toEqual(streakFields(c.atT2));
  });
});
