import { NextRequest, NextResponse } from 'next/server';
import { getCachedSnapshot, MAX_CACHED_EVENTS, type WorldEvent } from '@/lib/world-state';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Filtered event query for agents — "high-salience conflict only" without
 * pulling the whole world and filtering client-side (which /api/agent/view
 * forces today).
 *
 * Filters run over the FULL cached set before the limit is applied. Asking
 * the snapshot for a small limit first would slice by salience across every
 * domain, so a narrow filter would only ever see whatever survived that cut.
 *
 * Returns domains_available / sources_available so an agent can discover what
 * it's allowed to filter on instead of guessing.
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const domain = q.get('domain')?.trim().toLowerCase() || null;
  const source = q.get('source')?.trim().toLowerCase() || null;
  const minSalience = Number(q.get('min_salience')) || 0;
  const since = Number(q.get('since')) || 0;
  const limit = Math.min(Math.max(Number(q.get('limit')) || 100, 1), MAX_CACHED_EVENTS);

  const snapshot = await getCachedSnapshot(request.nextUrl.origin, MAX_CACHED_EVENTS);

  const domainsAvailable: Record<string, number> = {};
  const sourcesAvailable: Record<string, number> = {};
  const matched: WorldEvent[] = [];

  for (const events of Object.values(snapshot.events_by_domain)) {
    for (const event of events) {
      domainsAvailable[event.category] = (domainsAvailable[event.category] || 0) + 1;
      sourcesAvailable[event.source] = (sourcesAvailable[event.source] || 0) + 1;
      if (domain && event.category.toLowerCase() !== domain) continue;
      if (source && event.source.toLowerCase() !== source) continue;
      if (event.salience < minSalience) continue;
      if (since && event.ts < since) continue;
      matched.push(event);
    }
  }

  // Regrouping by domain loses the global ordering, so restore it — same key
  // as the snapshot itself: most salient first, newest breaking ties.
  matched.sort((a, b) => b.salience - a.salience || b.ts - a.ts);

  return NextResponse.json({
    generated_at: snapshot.generated_at,
    events: matched.slice(0, limit),
    event_count: Math.min(matched.length, limit),
    total_matched: matched.length,
    filters: { domain, source, min_salience: minSalience, since, limit },
    domains_available: domainsAvailable,
    sources_available: sourcesAvailable,
    source_errors: snapshot.source_errors,
  });
}
