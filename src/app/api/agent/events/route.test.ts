import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';

/**
 * Filter behaviour for /api/agent/events. The feed fan-out is stubbed — what's
 * under test is the filtering, ordering and discovery metadata, not the feeds.
 */

const realFetch = globalThis.fetch;

/** Load the route with an empty world cache so tests don't leak state into each other. */
async function loadRoute() {
  vi.resetModules();
  const g = globalThis as Record<string, unknown>;
  delete g.cassandraWorld;
  delete g.cassandraWorldInFlight;
  return (await import('./route')).GET;
}

const call = async (GET: (r: NextRequest) => Promise<Response>, query = '') =>
  (await GET(new NextRequest(`http://test.local/api/agent/events${query}`))).json();

beforeEach(() => {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    // Give the conflict feed a hot-word title so salience varies across domains.
    const title = url.includes('/api/conflicts') ? 'War escalates near the border' : 'Routine bulletin';
    return new Response(JSON.stringify({ events: [{ title, description: 'body' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('GET /api/agent/events', () => {
  it('returns events plus the discovery metadata an agent needs to filter', async () => {
    const body = await call(await loadRoute());

    expect(body.events.length).toBeGreaterThan(0);
    expect(Object.keys(body.domains_available).length).toBeGreaterThan(1);
    expect(Object.keys(body.sources_available)).toContain('conflicts');
    expect(body.total_matched).toBeGreaterThanOrEqual(body.event_count);
  });

  it('filters by domain', async () => {
    const body = await call(await loadRoute(), '?domain=conflict');

    expect(body.events.length).toBeGreaterThan(0);
    expect([...new Set(body.events.map((e: { category: string }) => e.category))]).toEqual(['conflict']);
  });

  it('filters by source', async () => {
    const body = await call(await loadRoute(), '?source=usgs');

    expect(body.events.length).toBeGreaterThan(0);
    expect([...new Set(body.events.map((e: { source: string }) => e.source))]).toEqual(['usgs']);
  });

  it('filters by salience, keeping the hot-word events and dropping routine ones', async () => {
    const body = await call(await loadRoute(), '?min_salience=0.9');

    expect(body.events.length).toBeGreaterThan(0);
    for (const e of body.events) expect(e.salience).toBeGreaterThanOrEqual(0.9);
    expect(body.events.every((e: { title: string }) => e.title.startsWith('War'))).toBe(true);
  });

  it('drops everything older than `since`', async () => {
    const GET = await loadRoute();
    const future = await call(GET, `?since=${Date.now() + 60_000}`);
    expect(future.events).toHaveLength(0);
    expect(future.total_matched).toBe(0);
  });

  it('applies limit while still reporting the full match count', async () => {
    const GET = await loadRoute();
    const all = await call(GET);
    const capped = await call(GET, '?limit=3');

    expect(capped.events).toHaveLength(3);
    expect(capped.event_count).toBe(3);
    // total_matched must describe the whole match, not the page — otherwise an
    // agent can't tell there's more to ask for.
    expect(capped.total_matched).toBe(all.total_matched);
  });

  it('filters across the whole cache, not just the most-salient slice', async () => {
    const GET = await loadRoute();
    const unfiltered = await call(GET, '?limit=5');
    const scoped = await call(GET, '?domain=economy&limit=5');

    // 'economy' is low-salience here, so it is absent from the top-5 overall —
    // a naive implementation that limited before filtering would return nothing.
    expect(unfiltered.events.some((e: { category: string }) => e.category === 'economy')).toBe(false);
    expect(scoped.events.length).toBeGreaterThan(0);
  });

  it('returns events most-salient first', async () => {
    const body = await call(await loadRoute());
    const sal = body.events.map((e: { salience: number }) => e.salience);
    expect([...sal].sort((a: number, b: number) => b - a)).toEqual(sal);
  });
});
