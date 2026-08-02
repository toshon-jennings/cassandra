/* eslint-disable @typescript-eslint/no-explicit-any */
export type WorldEvent = {
  id: string;
  title: string;
  summary: string;
  category: string;
  source: string;
  lat: number | null;
  lng: number | null;
  url: string;
  salience: number;
  ts: number;
  raw?: Record<string, unknown>;
};

export type WorldBrief = {
  id: string;
  ts: number;
  event_count: number;
  domains: Record<string, number>;
  text: string;
  top_events: string[];
  source_errors: Record<string, string>;
};

export type AgentSnapshot = {
  generated_at: number;
  summary: string;
  domains: Record<string, number>;
  events_by_domain: Record<string, WorldEvent[]>;
  event_count: number;
  world: WorldBrief;
  source_errors: Record<string, string>;
};

type Feed = {
  path: string;
  source: string;
  category: string;
};

const FEEDS: Feed[] = [
  { path: '/api/news', source: 'news', category: 'news' },
  { path: '/api/gdelt', source: 'gdelt', category: 'geopolitical' },
  { path: '/api/conflicts', source: 'conflicts', category: 'conflict' },
  { path: '/api/earthquakes', source: 'usgs', category: 'seismic' },
  { path: '/api/weather', source: 'weather', category: 'weather' },
  { path: '/api/nws-alerts', source: 'nws', category: 'weather' },
  { path: '/api/fires', source: 'firms', category: 'wildfire' },
  { path: '/api/air-quality', source: 'openaq', category: 'air-quality' },
  { path: '/api/country-risk', source: 'risk', category: 'instability' },
  { path: '/api/cyber-threats', source: 'cyber', category: 'cyber' },
  { path: '/api/infrastructure', source: 'infrastructure', category: 'infrastructure' },
  { path: '/api/markets', source: 'markets', category: 'markets' },
  { path: '/api/crypto', source: 'crypto', category: 'markets' },
  { path: '/api/polymarket', source: 'polymarket', category: 'market-odds' },
  { path: '/api/frontlines', source: 'frontlines', category: 'conflict' },
  { path: '/api/displacement', source: 'unhcr', category: 'displacement' },
  { path: '/api/economy', source: 'worldbank', category: 'economy' },
  { path: '/api/censorship', source: 'ooni', category: 'censorship' },
  { path: '/api/health-outbreaks', source: 'who', category: 'health' },
  { path: '/api/unrest', source: 'unrest', category: 'unrest' },
  { path: '/api/food-security', source: 'hungermap', category: 'food' },
  { path: '/api/unemployment', source: 'wb-unemployment', category: 'economy' },
  { path: '/api/gdp-growth', source: 'wb-gdp', category: 'economy' },
  { path: '/api/poverty', source: 'wb-poverty', category: 'economy' },
  { path: '/api/internet-outages', source: 'ioda', category: 'connectivity' },
  { path: '/api/maritime', source: 'maritime-ais', category: 'maritime' },
  { path: '/api/events?since=24h&limit=200', source: 'event-log', category: 'event-log' },
];

const HOT_WORDS: Record<string, number> = {
  war: 1,
  attack: 0.9,
  strike: 0.85,
  missile: 0.95,
  killed: 0.85,
  coup: 0.95,
  invasion: 1,
  nuclear: 1,
  explosion: 0.8,
  protest: 0.65,
  riot: 0.7,
  election: 0.7,
  ceasefire: 0.8,
  sanction: 0.7,
  collapse: 0.8,
  earthquake: 0.7,
  outbreak: 0.85,
  crisis: 0.75,
  hurricane: 0.9,
  typhoon: 0.9,
  cyclone: 0.9,
  tornado: 0.8,
  flood: 0.8,
  wildfire: 0.8,
  breach: 0.75,
  ransomware: 0.8,
  famine: 0.85,
  drought: 0.7,
};

/** Ceiling on the cached event list — matches the largest `limit` any route accepts. */
export const MAX_CACHED_EVENTS = 500;

/** How long a cached world read stays servable before a refresh is triggered. */
const WORLD_TTL_MS = Number(process.env.CASSANDRA_WORLD_TTL_SEC || 300) * 1000;

type FetchedWorld = {
  events: WorldEvent[];
  sourceErrors: Record<string, string>;
  fetched_at: number;
};

const globalForWorld = globalThis as unknown as {
  cassandraWorld?: FetchedWorld;
  cassandraWorldInFlight?: Promise<FetchedWorld>;
};

/**
 * The expensive half — fan out across every feed. One call here is ~27
 * outbound requests, which is why callers should prefer getCachedSnapshot.
 */
async function fetchWorld(origin: string): Promise<FetchedWorld> {
  const results = await Promise.allSettled(FEEDS.map((feed) => fetchFeed(origin, feed)));
  const events: WorldEvent[] = [];
  const sourceErrors: Record<string, string> = {};

  for (let i = 0; i < results.length; i++) {
    const feed = FEEDS[i];
    const result = results[i];
    if (result.status === 'fulfilled') {
      events.push(...result.value.events);
      if (result.value.error) sourceErrors[feed.source] = result.value.error;
    } else {
      sourceErrors[feed.source] = result.reason instanceof Error ? result.reason.message : String(result.reason);
    }
  }

  return {
    events: events
      .filter((event) => event.title)
      .sort((a, b) => b.salience - a.salience || b.ts - a.ts)
      .slice(0, MAX_CACHED_EVENTS),
    sourceErrors,
    fetched_at: Date.now(),
  };
}

/**
 * The cheap half — shape an already-fetched world at the requested limit.
 * Timestamps report when the data was *fetched*, not when it was shaped, so
 * a caller can always tell how stale a cached read is.
 */
function shapeSnapshot(fetched: FetchedWorld, limit: number): AgentSnapshot {
  const sorted = fetched.events.slice(0, limit);
  const world = buildBrief(sorted, fetched.sourceErrors, fetched.fetched_at);
  const eventsByDomain: Record<string, WorldEvent[]> = {};
  for (const event of sorted) {
    if (!eventsByDomain[event.category]) eventsByDomain[event.category] = [];
    eventsByDomain[event.category].push(event);
  }

  return {
    generated_at: fetched.fetched_at,
    summary: world.text,
    domains: world.domains,
    events_by_domain: eventsByDomain,
    event_count: sorted.length,
    world,
    source_errors: fetched.sourceErrors,
  };
}

/** Always-live read. Used where freshness must not be traded away (oracle runs). */
export async function buildAgentSnapshot(origin: string, limit = 260): Promise<AgentSnapshot> {
  return shapeSnapshot(await fetchWorld(origin), limit);
}

/**
 * Single-flight refresh: concurrent callers share one fan-out rather than each
 * firing its own 27 requests. An agent polling the API can't stampede the feeds.
 */
export function refreshWorldCache(origin: string): Promise<FetchedWorld> {
  if (globalForWorld.cassandraWorldInFlight) return globalForWorld.cassandraWorldInFlight;
  const inFlight = fetchWorld(origin)
    .then((world) => {
      globalForWorld.cassandraWorld = world;
      return world;
    })
    .finally(() => {
      globalForWorld.cassandraWorldInFlight = undefined;
    });
  globalForWorld.cassandraWorldInFlight = inFlight;
  return inFlight;
}

/**
 * Cached read — the default for every agent-facing route.
 *
 * Cold cache blocks on a live build; a stale cache is served immediately while
 * a refresh runs behind it. The scheduler keeps this warm when OSIRIS_WORKER=1,
 * but build-on-miss means it works identically without a worker (plain
 * `npm run dev`), just paying the fan-out on the first request.
 */
export async function getCachedSnapshot(origin: string, limit = 260): Promise<AgentSnapshot> {
  const cached = globalForWorld.cassandraWorld;
  if (!cached) return shapeSnapshot(await refreshWorldCache(origin), limit);
  if (Date.now() - cached.fetched_at > WORLD_TTL_MS) {
    refreshWorldCache(origin).catch(() => {});
  }
  return shapeSnapshot(cached, limit);
}

async function fetchFeed(origin: string, feed: Feed): Promise<{ events: WorldEvent[]; error?: string }> {
  const url = new URL(feed.path, origin);
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(35_000) });
  if (!res.ok) return { events: [], error: `${res.status}` };
  const data = await res.json();
  const events = normalizeFeed(data, feed);
  return { events, error: typeof data?.error === 'string' ? data.error : undefined };
}

function normalizeFeed(data: any, feed: Feed): WorldEvent[] {
  if (feed.source === 'markets' || feed.source === 'crypto') return marketEvents(data, feed.source);
  if (feed.source === 'frontlines') return frontlineEvents(data);
  if (feed.source === 'maritime-ais') return maritimeEvents(data);
  if (feed.source === 'event-log') return eventLogEvents(data);
  if (typeof data?.summary === 'string' && data.summary && Array.isArray(data?.features)) {
    return [
      summaryEvent(data.summary, feed.source, feed.category),
      ...findItems(data).slice(0, 12).map((item) => toEvent(item, feed)).filter(Boolean),
    ] as WorldEvent[];
  }
  return findItems(data).slice(0, 80).map((item) => toEvent(item, feed)).filter(Boolean) as WorldEvent[];
}

function findItems(data: any): any[] {
  if (Array.isArray(data)) return data.filter((item) => item && typeof item === 'object');
  if (!data || typeof data !== 'object') return [];
  for (const key of ['events', 'items', 'features', 'news', 'articles', 'threats', 'countries', 'markets', 'stations', 'fires', 'earthquakes']) {
    if (Array.isArray(data[key])) return data[key].filter((item: any) => item && typeof item === 'object');
  }
  for (const value of Object.values(data)) {
    if (Array.isArray(value) && value.some((item) => item && typeof item === 'object')) return value as any[];
  }
  return [];
}

function toEvent(raw: any, feed: Feed): WorldEvent | null {
  const props = raw?.properties && typeof raw.properties === 'object' ? raw.properties : raw;
  const title = text(props, 'title', 'name', 'headline', 'question', 'label', 'place', 'event') || text(raw, 'title', 'name');
  if (!title) return null;
  const summary = text(props, 'description', 'summary', 'snippet', 'content', 'machine_assessment', 'headline', 'area') || '';
  const [lat, lng] = coords(raw, props);
  const category = text(props, 'category', 'type', 'layer') || feed.category;
  return {
    id: stableId(feed.source, title, lat, lng),
    title: title.slice(0, 240),
    summary: summary.slice(0, 1200),
    category,
    source: feed.source,
    lat,
    lng,
    url: text(props, 'url', 'link', 'source', '@id') || '',
    salience: salience(title, summary, props),
    ts: timestamp(props),
    raw: trimRaw(props),
  };
}

function marketEvents(data: any, source: string): WorldEvent[] {
  const out: WorldEvent[] = [];
  const emit = (name: string, quote: any) => {
    if (!quote || typeof quote !== 'object' || quote.price == null) return;
    const change = Number(quote.change_percent || 0);
    out.push({
      id: stableId(source, name, null, null),
      title: `${name}: ${quote.price}${Number.isFinite(change) ? ` (${change >= 0 ? '+' : ''}${Math.round(change * 100) / 100}%)` : ''}`,
      summary: 'Live market quote',
      category: 'markets',
      source,
      lat: null,
      lng: null,
      url: '',
      salience: Math.min(1, 0.45 + Math.abs(change) / 10),
      ts: Date.now(),
      raw: trimRaw(quote),
    });
  };
  const root = data?.crypto && typeof data.crypto === 'object' ? data.crypto : data;
  for (const [key, value] of Object.entries(root || {})) {
    if (value && typeof value === 'object' && 'price' in value) emit(key, value);
    else if (value && typeof value === 'object') {
      for (const [name, quote] of Object.entries(value)) emit(name, quote);
    }
  }
  return out;
}

function frontlineEvents(data: any): WorldEvent[] {
  const features = Array.isArray(data?.features) ? data.features : [];
  if (!features.length) return [];
  const occupied = features.filter((feature: any) => feature?.properties?.status === 'occupied').length;
  const contested = features.filter((feature: any) => feature?.properties?.status === 'contested').length;
  return [{
    id: stableId('frontlines', 'ukraine-warfront', 48.5, 31.2),
    title: `Ukraine warfront: ${occupied} occupied territory areas, ${contested} contested zones`,
    summary: `DeepStateMap territory control, updated ${data?.updated || 'recently'}.`,
    category: 'conflict',
    source: 'frontlines',
    lat: 48.5,
    lng: 31.2,
    url: 'https://deepstatemap.live/',
    salience: 0.9,
    ts: Date.now(),
  }];
}

function maritimeEvents(data: any): WorldEvent[] {
  const shipCount = Array.isArray(data?.ships) ? data.ships.length : 0;
  if (!shipCount) return []; // AIS_API_KEY not configured or stream not yet connected
  const hotChokepoints = (data?.chokepoints || [])
    .filter((c: any) => c.risk === 'CRITICAL' || c.risk === 'HIGH')
    .map((c: any) => `${c.name} (${c.risk})`);
  const congestedPorts = (data?.ports || [])
    .filter((p: any) => p.congestion === 'SEVERE' || p.congestion === 'CONGESTED')
    .map((p: any) => `${p.name} (${p.congestion})`);
  const parts = [`${shipCount.toLocaleString()} live AIS vessels tracked`];
  if (hotChokepoints.length) parts.push(`chokepoints: ${hotChokepoints.slice(0, 4).join(', ')}`);
  if (congestedPorts.length) parts.push(`congested ports: ${congestedPorts.slice(0, 4).join(', ')}`);
  return [{
    id: stableId('maritime-ais', 'live-vessel-traffic', null, null),
    title: `Maritime traffic: ${shipCount.toLocaleString()} live vessels`,
    summary: parts.join('; '),
    category: 'maritime',
    source: 'maritime-ais',
    lat: null,
    lng: null,
    url: '',
    salience: hotChokepoints.length ? 0.75 : 0.4,
    ts: Date.now(),
  }];
}

function eventLogEvents(data: any): WorldEvent[] {
  return (data?.events || []).map((row: any) => ({
    id: `event-log-${row.id}`,
    title: row.title || row.payload?.title || 'Persisted event',
    summary: row.payload?.description || row.payload?.summary || '',
    category: row.layer || 'event-log',
    source: 'event-log',
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    url: row.payload?.url || row.payload?.link || '',
    salience: severitySalience(row.severity),
    ts: new Date(row.ts).getTime() || Date.now(),
    raw: trimRaw(row.payload || row),
  }));
}

function summaryEvent(summary: string, source: string, category: string): WorldEvent {
  return {
    id: stableId(source, summary, null, null),
    title: summary.slice(0, 220),
    summary,
    category,
    source,
    lat: null,
    lng: null,
    url: '',
    salience: 0.75,
    ts: Date.now(),
  };
}

function buildBrief(events: WorldEvent[], sourceErrors: Record<string, string>, ts = Date.now()): WorldBrief {
  const byCategory = new Map<string, WorldEvent[]>();
  for (const event of events) {
    const list = byCategory.get(event.category) || [];
    list.push(event);
    byCategory.set(event.category, list);
  }
  const domains: Record<string, number> = {};
  const lines: string[] = [];
  const orderedCategories = [...byCategory.entries()].sort((a, b) => b[1].length - a[1].length);
  for (const [category, list] of orderedCategories) {
    domains[category] = list.length;
    lines.push(`\n[${category.toUpperCase()}] (${list.length} signals)`);
    for (const event of list.slice(0, 8).sort((a, b) => b.salience - a.salience)) {
      const loc = event.lat != null && event.lng != null ? ` @${event.lat.toFixed(1)},${event.lng.toFixed(1)}` : '';
      const extra = event.summary ? ` - ${event.summary.slice(0, 140)}` : '';
      lines.push(`- ${event.title}${extra}${loc}`);
    }
  }
  return {
    id: `brief-${ts}`,
    ts,
    event_count: events.length,
    domains,
    text: lines.join('\n').trim().slice(0, 8500),
    top_events: selectDiverseTopEvents(byCategory, 30),
    source_errors: sourceErrors,
  };
}

function selectDiverseTopEvents(byCategory: Map<string, WorldEvent[]>, limit: number): string[] {
  const categories = [...byCategory.entries()]
    .map(([category, list]) => ({
      category,
      list: list
        .slice()
        .sort((a, b) => b.salience - a.salience || b.ts - a.ts)
        .filter((event, index, sorted) => sorted.findIndex((candidate) => normalizedTitle(candidate.title) === normalizedTitle(event.title)) === index),
      topSalience: Math.max(...list.map((event) => event.salience)),
    }))
    .filter((entry) => entry.list.length > 0)
    .sort((a, b) => b.topSalience - a.topSalience || b.list.length - a.list.length);

  const out: string[] = [];
  const seen = new Set<string>();
  for (let offset = 0; out.length < limit; offset++) {
    let added = false;
    for (const entry of categories) {
      const event = entry.list[offset];
      if (!event) continue;
      const key = normalizedTitle(event.title);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(event.title);
      added = true;
      if (out.length >= limit) break;
    }
    if (!added) break;
  }
  return out;
}

function normalizedTitle(title: string) {
  return title.toLowerCase().replace(/\s+/g, ' ').trim();
}

function text(obj: any, ...keys: string[]): string {
  for (const key of keys) {
    const value = obj?.[key];
    if (typeof value === 'string' && value.trim()) return value.replace(/<[^>]+>/g, '').trim();
  }
  return '';
}

function coords(raw: any, props: any): [number | null, number | null] {
  let lat = props?.lat ?? props?.latitude ?? raw?.lat ?? raw?.latitude;
  let lng = props?.lng ?? props?.lon ?? props?.longitude ?? raw?.lng ?? raw?.lon ?? raw?.longitude;
  const geoCoords = raw?.geometry?.coordinates || props?.geometry?.coordinates || props?.coords || raw?.coords;
  if ((lat == null || lng == null) && Array.isArray(geoCoords) && geoCoords.length >= 2) {
    lng = geoCoords[0];
    lat = geoCoords[1];
  }
  if ((lat == null || lng == null) && Array.isArray(props?.coords) && props.coords.length >= 2) {
    lat = props.coords[0];
    lng = props.coords[1];
  }
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return [null, null];
  return [nLat, nLng];
}

function salience(title: string, summary: string, raw: any): number {
  let score = 0.4;
  const combined = `${title} ${summary}`.toLowerCase();
  for (const [word, weight] of Object.entries(HOT_WORDS)) {
    if (combined.includes(word)) score = Math.max(score, weight);
  }
  const risk = raw?.risk_score ?? raw?.severity_score;
  if (typeof risk === 'number') score = Math.max(score, Math.min(1, risk > 1 ? risk / 10 : risk));
  return Math.round(Math.min(1, score) * 100) / 100;
}

function severitySalience(severity?: string): number {
  switch ((severity || '').toUpperCase()) {
    case 'CRITICAL': return 1;
    case 'HIGH': return 0.85;
    case 'ELEVATED': return 0.65;
    case 'MODERATE': return 0.5;
    default: return 0.35;
  }
}

function timestamp(raw: any): number {
  const value = raw?.ts ?? raw?.time ?? raw?.timestamp ?? raw?.published ?? raw?.date ?? raw?.lastUpdated;
  if (typeof value === 'number') return value;
  const parsed = new Date(value || Date.now()).getTime();
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function trimRaw(raw: any): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(Object.entries(raw).slice(0, 20));
}

function stableId(source: string, title: string, lat: number | null, lng: number | null) {
  const seed = `${source}:${title}:${lat ?? ''}:${lng ?? ''}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (Math.imul(31, hash) + seed.charCodeAt(i)) | 0;
  return `${source}-${Math.abs(hash).toString(36)}`;
}
