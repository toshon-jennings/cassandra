/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — Background Scheduler
 *
 *  Started once (see src/instrumentation.ts) by the container that has
 *  OSIRIS_WORKER=1. Runs three loops on a persistent server — something
 *  the serverless model can't do:
 *
 *    snapshotLoop  → poll live feeds, write to the event log, dedup.
 *                    Newly-inserted rows are what's "new" → they drive alerts.
 *    briefingLoop  → once a day, compile + deliver a markdown briefing.
 *    worldLoop     → keep the agent-facing world snapshot warm, so
 *                    /api/agent/view serves a cache instead of fanning out
 *                    across every feed on each request.
 *
 *  The event-ingest + dedup path is fully working (news is the worked
 *  example). Alert-rule matching is wired; richer rules + the briefing
 *  assembly are marked TODO.
 * ═══════════════════════════════════════════════════════════════
 */

import { getDb, runMigrations, parseJson } from './db';
import { refreshWorldCache } from './world-state';

/** Normalize a timestamp to ISO, or null if unparseable (→ falls back to now()). */
function safeIso(v: string | Date | undefined): string | null {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

const SNAPSHOT_INTERVAL_MS = 5 * 60_000;   // poll feeds every 5 min
const WORLD_INTERVAL_MS = 5 * 60_000;      // keep the agent world snapshot warm
const CLOCK_INTERVAL_MS = 60_000;          // check the briefing clock every minute
const INTERNAL_BASE = process.env.OSIRIS_INTERNAL_URL || 'http://localhost:3000';
const BRIEFING_HOUR = Number(process.env.OSIRIS_BRIEFING_HOUR ?? 7); // local-time hour, 0–23

interface EventInput {
  layer: string;
  kind?: string;
  title?: string;
  severity?: string;
  lat?: number | null;
  lng?: number | null;
  payload?: unknown;
  dedup_key: string;
  ts?: string | Date;
}

interface StoredEvent extends EventInput {
  id: number;
}

const log = (...a: unknown[]) => console.log('[osiris-scheduler]', ...a);
const err = (...a: unknown[]) => console.error('[osiris-scheduler]', ...a);

/* ── entrypoint ─────────────────────────────────────────────── */

export async function startScheduler(): Promise<void> {
  runMigrations();
  seedWatchlists();
  log('migrations applied — loops starting');

  const tick = (name: string, fn: () => Promise<void>) =>
    fn().catch((e) => err(`${name} failed:`, e));

  tick('snapshot', snapshotLoop); // run once on boot
  tick('world', worldLoop);       // warm the agent cache before the first request
  setInterval(() => tick('snapshot', snapshotLoop), SNAPSHOT_INTERVAL_MS);
  setInterval(() => tick('world', worldLoop), WORLD_INTERVAL_MS);
  setInterval(() => tick('briefing', briefingLoop), CLOCK_INTERVAL_MS);
}

/**
 * Keep the agent-facing world snapshot warm so /api/agent/view answers from
 * cache. Reaches the app over INTERNAL_BASE, so OSIRIS_INTERNAL_URL must point
 * at the port this app actually listens on (3000 in the container, 4000 under
 * `npm run dev`). If it can't, nothing breaks — the cache just stays cold and
 * routes fall back to building on demand.
 */
async function worldLoop(): Promise<void> {
  const world = await refreshWorldCache(INTERNAL_BASE);
  log(`world cache warmed — ${world.events.length} events`);
}

/* ── starter watchlist seed ─────────────────────────────────── */

/**
 * Insert one starter watchlist on first boot so alerts work out of the box.
 * Idempotent: skips if any watchlist already exists (won't clobber your own
 * or re-add after you've set things up). Opt out with OSIRIS_SEED_WATCHLIST=0.
 * Centre defaults to Philadelphia; override with OSIRIS_HOME_LAT/LNG/RADIUS_KM.
 */
function seedWatchlists(): void {
  const db = getDb();
  if (!db || process.env.OSIRIS_SEED_WATCHLIST === '0') return;
  const { c } = db.prepare('SELECT COUNT(*) AS c FROM watchlists').get() as { c: number };
  if (c > 0) return;

  const lat = Number(process.env.OSIRIS_HOME_LAT ?? 39.9526);
  const lng = Number(process.env.OSIRIS_HOME_LNG ?? -75.1652);
  const radius = Number(process.env.OSIRIS_HOME_RADIUS_KM ?? 500);
  db.prepare('INSERT INTO watchlists (name, rules, enabled) VALUES (?, ?, 1)').run(
    'Home AOI (starter)',
    JSON.stringify({ layers: ['news'], min_severity: 'ELEVATED', center: { lat, lng }, radius_km: radius }),
  );
  log(`seeded starter watchlist "Home AOI" @ ${lat},${lng} r=${radius}km — edit via /api/watchlists`);
}

/* ── ingest + dedup (the core primitive) ────────────────────── */

/**
 * Insert events, skipping ones already seen (matched on dedup_key).
 * Returns only the rows that were actually new — i.e. the alert candidates.
 */
function ingestEvents(events: EventInput[]): StoredEvent[] {
  const db = getDb();
  if (!db || events.length === 0) return [];
  // datetime(?) normalizes ISO input to SQLite's canonical 'YYYY-MM-DD HH:MM:SS'
  // so it sorts/compares consistently with datetime('now') defaults.
  const stmt = db.prepare(
    `INSERT INTO events (ts, layer, kind, title, severity, lat, lng, payload, dedup_key)
     VALUES (COALESCE(datetime(?), datetime('now')), ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (dedup_key) DO NOTHING`,
  );
  const fresh: StoredEvent[] = [];
  for (const e of events) {
    const r = stmt.run(
      safeIso(e.ts), e.layer, e.kind ?? null, e.title ?? null, e.severity ?? null,
      e.lat ?? null, e.lng ?? null, JSON.stringify(e.payload ?? {}), e.dedup_key,
    );
    // changes > 0 ⇒ the row was new (not a dedup conflict) ⇒ alert candidate.
    if (r.changes > 0) fresh.push({ ...e, id: Number(r.lastInsertRowid) });
  }
  return fresh;
}

/* ── snapshot loop ──────────────────────────────────────────── */

async function snapshotLoop(): Promise<void> {
  // Worked example: the news layer. /api/news runs server-side and already
  // emits a stable per-item `id` (md5 of link+date) — ideal as a dedup key.
  // Extend by adding more sources here (gdelt, conflicts, malware, …).
  const fresh = ingestEvents(await fetchNewsEvents());
  if (fresh.length) {
    log(`ingested ${fresh.length} new events`);
    await evaluateAlerts(fresh);
  }
  // TODO: add other server-side layers, e.g.
  //   ingestEvents(await fetchGdeltEvents())
  //   ingestEvents(await fetchConflictEvents())
  // (Earthquakes fetch client-side — datacenter IPs are blocked — so they'd
  //  need a different ingestion path than a plain server fetch.)
}

async function fetchNewsEvents(): Promise<EventInput[]> {
  const res = await fetch(`${INTERNAL_BASE}/api/news`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`/api/news -> ${res.status}`);
  const body = await res.json();
  const items: any[] = body.news ?? body.articles ?? [];
  return items
    .filter((a) => a?.id)
    .map((a) => {
      const score = a.risk_score ?? 0;
      return {
        layer: 'news',
        title: a.title,
        severity: score >= 8 ? 'CRITICAL' : score >= 6 ? 'HIGH' : score >= 4 ? 'ELEVATED' : 'LOW',
        lat: a.coords?.[0] ?? null,
        lng: a.coords?.[1] ?? null,
        ts: a.published,
        payload: a,
        dedup_key: `news:${a.id}`,
      };
    });
}

/* ── alert evaluation + delivery ────────────────────────────── */

async function evaluateAlerts(events: StoredEvent[]): Promise<void> {
  const db = getDb();
  if (!db) return;
  const watchlists = db.prepare('SELECT * FROM watchlists WHERE enabled = 1').all() as any[];
  if (watchlists.length === 0) return;

  for (const ev of events) {
    for (const wl of watchlists) {
      const rules = parseJson<any>(wl.rules, {});
      if (matches(wl, rules, ev)) {
        await deliver(wl.webhook_url || process.env.ALERT_WEBHOOK_URL, wl, ev);
      }
    }
  }
}

/** Does an event satisfy a watchlist's geography + rule filters? */
function matches(wl: any, rules: any, ev: StoredEvent): boolean {
  // Layer filter
  if (Array.isArray(rules.layers) && rules.layers.length && !rules.layers.includes(ev.layer)) {
    return false;
  }
  // Severity floor
  if (rules.min_severity && rank(ev.severity) < rank(rules.min_severity)) return false;

  // Geography: bounding box, then optional center+radius. Events without
  // coordinates only match watchlists that have no geographic constraint.
  const hasGeo = ev.lat != null && ev.lng != null;
  const hasBox = wl.min_lat != null && wl.min_lng != null && wl.max_lat != null && wl.max_lng != null;
  const hasRadius = rules.center?.lat != null && rules.center?.lng != null && rules.radius_km != null;

  if (hasBox || hasRadius) {
    if (!hasGeo) return false;
    if (hasBox && !(ev.lat! >= wl.min_lat && ev.lat! <= wl.max_lat && ev.lng! >= wl.min_lng && ev.lng! <= wl.max_lng)) {
      return false;
    }
    if (hasRadius && haversineKm(ev.lat!, ev.lng!, rules.center.lat, rules.center.lng) > rules.radius_km) {
      return false;
    }
  }
  return true;
}

const SEVERITY_ORDER = ['LOW', 'MODERATE', 'ELEVATED', 'HIGH', 'CRITICAL'];
const rank = (s?: string) => SEVERITY_ORDER.indexOf((s ?? 'LOW').toUpperCase());

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/* ── webhook delivery (ntfy push or generic JSON) ───────────── */

const ALERT_FORMAT = (process.env.OSIRIS_ALERT_FORMAT || 'json').toLowerCase();
const NTFY_MAX_BODY = 3900; // ntfy.sh body limit is ~4KB

const NTFY_PRIORITY: Record<string, string> = {
  CRITICAL: 'urgent', HIGH: 'high', ELEVATED: 'default', MODERATE: 'low', LOW: 'low',
};

/** HTTP header values must be single-line; strip CR/LF and cap length. */
function headerSafe(v: unknown, max = 250): string {
  return String(v ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max);
}

/**
 * POST to a webhook. With OSIRIS_ALERT_FORMAT=ntfy the body is the human
 * message and metadata rides in ntfy headers (Title/Priority/Tags/Click/
 * Markdown); otherwise a generic JSON payload is sent (Discord, custom, …).
 */
async function postWebhook(
  url: string,
  opts: { title: string; message: string; priority?: string; tags?: string; click?: string; markdown?: boolean; json: unknown },
): Promise<void> {
  if (ALERT_FORMAT === 'ntfy') {
    const headers: Record<string, string> = { Title: headerSafe(opts.title) };
    if (opts.priority) headers['Priority'] = opts.priority;
    if (opts.tags) headers['Tags'] = headerSafe(opts.tags);
    if (opts.click) headers['Click'] = headerSafe(opts.click, 500);
    if (opts.markdown) headers['Markdown'] = 'yes';
    const body = opts.message.length > NTFY_MAX_BODY
      ? opts.message.slice(0, NTFY_MAX_BODY) + '\n…[truncated]'
      : opts.message;
    await fetch(url, { method: 'POST', headers, body });
  } else {
    await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(opts.json),
    });
  }
}

async function deliver(url: string | undefined, wl: any, ev: StoredEvent): Promise<void> {
  if (!url) {
    log(`MATCH (no webhook configured): "${wl.name}" ← ${ev.layer}/${ev.severity} ${ev.title ?? ''}`);
    return;
  }
  const link = (ev.payload as any)?.link || (ev.payload as any)?.url;
  try {
    await postWebhook(url, {
      title: `CASSANDRA · ${wl.name}`,
      message: `${ev.severity ?? ''} ${ev.layer}: ${ev.title ?? '(no title)'}`.trim(),
      priority: NTFY_PRIORITY[(ev.severity ?? 'LOW').toUpperCase()] ?? 'default',
      tags: 'rotating_light',
      click: link,
      json: { watchlist: wl.name, event: ev },
    });
  } catch (e) {
    err('webhook delivery failed:', e);
  }
}

/* ── daily briefing loop ────────────────────────────────────── */

const BRIEFING_WEBHOOK = process.env.OSIRIS_BRIEFING_WEBHOOK_URL || process.env.ALERT_WEBHOOK_URL;
const BRIEFING_DIR = process.env.OSIRIS_BRIEFING_DIR; // optional: drop a .md file for a digest loader
let lastBriefingDay = '';

async function briefingLoop(): Promise<void> {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  if (now.getHours() !== BRIEFING_HOUR || today === lastBriefingDay) return;
  lastBriefingDay = today; // one attempt per day — avoids retry storms on misconfig
  log(`briefing due for ${today}`);

  const context = buildContextFromEvents();
  const total =
    context.news.length + context.earthquakes.length +
    context.threats.length + context.cyberAlerts.length;
  if (total === 0) {
    log('briefing skipped — no events in the last 24h');
    return;
  }

  // The generation engine already exists; we just feed it the event log.
  const res = await fetch(`${INTERNAL_BASE}/api/ai/briefing`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ context }),
  });
  if (!res.ok) {
    err(`/api/ai/briefing -> ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return;
  }
  const { briefing, provider } = await res.json();
  log(`briefing generated (${provider}, ${briefing.length} chars)`);
  await deliverBriefing(today, provider, briefing);
}

/**
 * Reconstruct an IntelligenceContext from the last 24h of the event log.
 * Each event stores its full original record in `payload`, so the per-feed
 * buckets the briefing expects come straight back out. Buckets fill in
 * automatically as more layers are added to snapshotLoop.
 */
function buildContextFromEvents() {
  const db = getDb();
  const ctx = {
    earthquakes: [] as any[],
    news: [] as any[],
    threats: [] as any[],
    cyberAlerts: [] as any[],
    timestamp: new Date().toISOString(),
  };
  if (!db) return ctx;

  const rows = db.prepare(
    `SELECT layer, payload FROM events
       WHERE ts > datetime('now', '-24 hours')
       ORDER BY ts DESC LIMIT 300`,
  ).all() as Array<{ layer: string; payload: string }>;
  for (const { layer, payload } of rows) {
    const p = parseJson<any>(payload, {});
    switch (layer) {
      case 'seismic':   ctx.earthquakes.push(p); break;
      case 'news':      ctx.news.push(p); break;
      case 'threats':
      case 'conflicts': ctx.threats.push(p); break;
      case 'cyber':
      case 'malware':   ctx.cyberAlerts.push(p); break;
    }
  }
  return ctx;
}

async function deliverBriefing(date: string, provider: string, markdown: string): Promise<void> {
  // 1) Optional file drop — feeds a morning context/digest loader directly.
  if (BRIEFING_DIR) {
    try {
      const { writeFile, mkdir } = await import('fs/promises');
      await mkdir(BRIEFING_DIR, { recursive: true });
      await writeFile(`${BRIEFING_DIR}/osiris-briefing-${date}.md`, markdown, 'utf8');
      log(`briefing written to ${BRIEFING_DIR}/osiris-briefing-${date}.md`);
    } catch (e) {
      err('briefing file write failed:', e);
    }
  }
  // 2) Optional webhook push (ntfy renders the markdown in-app).
  if (BRIEFING_WEBHOOK) {
    try {
      await postWebhook(BRIEFING_WEBHOOK, {
        title: `CASSANDRA Briefing · ${date}`,
        message: markdown,
        priority: 'low',
        tags: 'newspaper',
        markdown: true,
        json: { type: 'briefing', date, provider, markdown },
      });
    } catch (e) {
      err('briefing webhook delivery failed:', e);
    }
  }
  if (!BRIEFING_DIR && !BRIEFING_WEBHOOK) {
    log('briefing generated but no delivery target set (OSIRIS_BRIEFING_DIR / OSIRIS_BRIEFING_WEBHOOK_URL)');
  }
}
