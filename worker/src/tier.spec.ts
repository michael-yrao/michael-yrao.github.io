import { describe, expect, it } from 'vitest';
import { tierOf } from './tier';

function kvWith(entries: Record<string, string>): KVNamespace {
  return { get: async (key: string) => entries[key] ?? null } as unknown as KVNamespace;
}

describe('tierOf', () => {
  const cases: readonly [string, Parameters<typeof tierOf>[1], string, 'free' | 'pro'][] = [
    ['no binding', {}, 'Alice', 'free'],
    ['missing key', { TIERS: kvWith({}) }, 'Alice', 'free'],
    ['pro, login lowercased', { TIERS: kvWith({ alice: 'pro' }) }, 'Alice', 'pro'],
    ['any other value', { TIERS: kvWith({ alice: 'enterprise' }) }, 'Alice', 'free'],
  ];
  it.each(cases)('%s', async (_name, env, login, expected) => {
    expect(await tierOf(login, env)).toBe(expected);
  });
});
