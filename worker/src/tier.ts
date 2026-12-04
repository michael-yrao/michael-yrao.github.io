export type Tier = 'free' | 'pro';

export interface TierEnv {
  /** Optional: key = GitHub login lowercased, value `pro`. Anything else, or no binding, is free. */
  readonly TIERS?: KVNamespace;
}

const PRO_VALUE = 'pro';

export async function tierOf(login: string, env: TierEnv): Promise<Tier> {
  if (env.TIERS === undefined) return 'free';
  const value = await env.TIERS.get(login.toLowerCase());
  return value === PRO_VALUE ? 'pro' : 'free';
}
