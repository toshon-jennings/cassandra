import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Cache behaviour for the agent-facing world snapshot. The feed fan-out is
 * stubbed out — what's under test is how often it runs, not what it returns.
 */

const ORIGIN = 'http://test.local';

let fetchCount = 0;
const realFetch = globalThis.fetch;

/**
 * Load world-state with a given TTL and an empty cache. The cache lives on
 * globalThis, so it has to be cleared between tests or state leaks across them.
 */
async function loadWorldState(ttlSec: string) {
  process.env.CASSANDRA_WORLD_TTL_SEC = ttlSec;
  vi.resetModules();
  const g = globalThis as Record<string, unknown>;
  delete g.cassandraWorld;
  delete g.cassandraWorldInFlight;
  return import('./world-state');
}

/** Settle pending microtasks plus a real tick, so background refreshes can run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

beforeEach(() => {
  fetchCount = 0;
  globalThis.fetch = vi.fn(async () => {
    fetchCount++;
    return new Response(JSON.stringify({ events: [{ title: 'Test event', description: 'body' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.CASSANDRA_WORLD_TTL_SEC;
});

describe('getCachedSnapshot', () => {
  it('fans out once on a cold cache, then serves without touching the network', async () => {
    const { getCachedSnapshot } = await loadWorldState('300');

    const cold = await getCachedSnapshot(ORIGIN, 3);
    const coldFetches = fetchCount;
    expect(coldFetches).toBeGreaterThan(20); // one call per feed

    const warm = await getCachedSnapshot(ORIGIN, 3);
    expect(fetchCount).toBe(coldFetches); // no new outbound calls
    expect(warm.generated_at).toBe(cold.generated_at);
  });

  it('serves any limit from the same fetch', async () => {
    const { getCachedSnapshot } = await loadWorldState('300');

    const small = await getCachedSnapshot(ORIGIN, 1);
    const after = fetchCount;
    const large = await getCachedSnapshot(ORIGIN, 50);

    expect(fetchCount).toBe(after);
    expect(large.generated_at).toBe(small.generated_at);
    expect(large.event_count).toBeGreaterThan(small.event_count);
  });

  it('reports when the data was fetched, not when it was shaped', async () => {
    const { getCachedSnapshot } = await loadWorldState('300');

    const first = await getCachedSnapshot(ORIGIN, 3);
    await settle();
    const second = await getCachedSnapshot(ORIGIN, 3);

    // A cached read must not look freshly generated, or callers can't judge staleness.
    expect(second.generated_at).toBe(first.generated_at);
    expect(second.world.ts).toBe(first.generated_at);
    expect(second.world.id).toBe(`brief-${first.generated_at}`);
  });

  it('collapses concurrent cold callers into a single fan-out', async () => {
    const { getCachedSnapshot } = await loadWorldState('300');

    const [a, b, c] = await Promise.all([
      getCachedSnapshot(ORIGIN, 3),
      getCachedSnapshot(ORIGIN, 3),
      getCachedSnapshot(ORIGIN, 3),
    ]);

    // Three callers, one fan-out — an agent polling can't stampede the feeds.
    expect(fetchCount).toBeLessThan(60);
    expect(a.generated_at).toBe(b.generated_at);
    expect(b.generated_at).toBe(c.generated_at);
  });

  it('serves stale data immediately and refreshes behind it', async () => {
    const { getCachedSnapshot } = await loadWorldState('0'); // everything is instantly stale

    const first = await getCachedSnapshot(ORIGIN, 3);
    const afterFirst = fetchCount;
    await settle();

    const stale = await getCachedSnapshot(ORIGIN, 3);
    expect(stale.generated_at).toBe(first.generated_at); // served the old copy, did not block

    await settle();
    expect(fetchCount).toBeGreaterThan(afterFirst); // ...and refreshed in the background

    const fresh = await getCachedSnapshot(ORIGIN, 3);
    expect(fresh.generated_at).toBeGreaterThan(first.generated_at);
  });
});

describe('buildAgentSnapshot', () => {
  it('always reads live, ignoring the cache', async () => {
    const { buildAgentSnapshot, getCachedSnapshot } = await loadWorldState('300');

    await getCachedSnapshot(ORIGIN, 3);
    const afterCached = fetchCount;

    await buildAgentSnapshot(ORIGIN, 3);
    expect(fetchCount).toBeGreaterThan(afterCached); // oracle runs must not get stale data
  });
});
