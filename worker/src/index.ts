import { runNightlyBackups } from './scheduled';
import { buildFetch, type Env } from './worker';

// The default deploy: no coach runtime. This entry must never import coach/container.ts, directly or
// transitively, so the free-plan bundle carries no Durable Object or container code.
export default {
  fetch: buildFetch(null),
  scheduled: (_controller: ScheduledController, env: Env, ctx: ExecutionContext) =>
    runNightlyBackups(env, ctx),
};
