/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — Event Log API (temporal replay source)
 *  GET /api/events?since=24h&layer=news&bbox=minLat,minLng,maxLat,maxLng&limit=500
 *
 *  Reads the persisted event log the scheduler writes to. This is what a
 *  time-slider / replay view queries to reconstruct "what happened when".
 *  All params optional; defaults to the last 24h, newest first.
 * ═══════════════════════════════════════════════════════════════
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb, parseJson } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Parse "24h" | "90m" | "7d" | an ISO timestamp → a SQL clause + optional param. */
function parseSince(raw: string | null): { clause: string; param?: string } {
  const m = raw?.match(/^(\d+)([mhd])$/);
  if (m) {
    const unit = { m: 'minutes', h: 'hours', d: 'days' }[m[2]]!;
    return { clause: `ts > datetime('now', '-${Number(m[1])} ${unit}')` };
  }
  if (raw) {
    const t = new Date(raw);
    if (!isNaN(t.getTime())) return { clause: 'ts > datetime(?)', param: t.toISOString() };
  }
  return { clause: `ts > datetime('now', '-24 hours')` };
}

export async function GET(request: NextRequest) {
  const db = getDb();
  if (!db) {
    return NextResponse.json({ error: 'Persistence unavailable.', code: 'NO_DB' }, { status: 503 });
  }

  const sp = request.nextUrl.searchParams;
  const since = parseSince(sp.get('since'));
  const layer = sp.get('layer');
  const bbox = sp.get('bbox')?.split(',').map(Number);
  const limit = Math.min(Number(sp.get('limit')) || 500, 2000);

  const where: string[] = [since.clause];
  const params: unknown[] = [];
  if (since.param) params.push(since.param);

  if (layer) {
    where.push('layer = ?');
    params.push(layer);
  }
  if (bbox?.length === 4 && bbox.every((n) => !isNaN(n))) {
    const [minLat, minLng, maxLat, maxLng] = bbox;
    where.push('lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?');
    params.push(minLat, maxLat, minLng, maxLng);
  }
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT id, ts, layer, kind, title, severity, lat, lng, payload
         FROM events WHERE ${where.join(' AND ')}
         ORDER BY ts DESC LIMIT ?`,
    )
    .all(...(params as any[])) as any[];

  // payload is stored as a JSON string — hand it back as an object.
  const events = rows.map((r) => ({ ...r, payload: parseJson(r.payload, {}) }));
  return NextResponse.json({ count: events.length, events });
}
