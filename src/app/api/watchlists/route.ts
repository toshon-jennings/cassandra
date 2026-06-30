/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — Watchlists API
 *  GET    /api/watchlists          list all
 *  POST   /api/watchlists          create  { name, bbox?, rules?, webhook_url?, enabled? }
 *  DELETE /api/watchlists?id=<id>  remove
 *
 *  Watchlists drive the scheduler's alert evaluation: a new ingested event
 *  that matches a watchlist's geography + rules POSTs to its webhook. They
 *  live server-side (not localStorage) because the scheduler — not the
 *  browser — evaluates them.
 * ═══════════════════════════════════════════════════════════════
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDb, parseJson } from '@/lib/db';

export const dynamic = 'force-dynamic';

function noDb() {
  return NextResponse.json(
    { error: 'Persistence unavailable.', code: 'NO_DB' },
    { status: 503 },
  );
}

/** Shape a stored row for the API: parse rules JSON, coerce enabled to boolean. */
function shape(row: any) {
  return { ...row, rules: parseJson(row.rules, {}), enabled: !!row.enabled };
}

export async function GET() {
  const db = getDb();
  if (!db) return noDb();
  const rows = db.prepare('SELECT * FROM watchlists ORDER BY created_at DESC').all();
  return NextResponse.json({ watchlists: rows.map(shape) });
}

export async function POST(request: NextRequest) {
  const db = getDb();
  if (!db) return noDb();

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON.', code: 'INVALID_BODY' }, { status: 400 });
  }
  if (!body?.name || typeof body.name !== 'string') {
    return NextResponse.json({ error: 'name is required.', code: 'MISSING_NAME' }, { status: 400 });
  }

  const enabled = typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : 1;
  const info = db
    .prepare(
      `INSERT INTO watchlists (name, min_lat, min_lng, max_lat, max_lng, rules, webhook_url, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      body.name,
      body.min_lat ?? null, body.min_lng ?? null, body.max_lat ?? null, body.max_lng ?? null,
      JSON.stringify(body.rules ?? {}),
      body.webhook_url ?? null,
      enabled,
    );

  const row = db.prepare('SELECT * FROM watchlists WHERE id = ?').get(Number(info.lastInsertRowid));
  return NextResponse.json({ watchlist: shape(row) }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const db = getDb();
  if (!db) return noDb();
  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required.', code: 'MISSING_ID' }, { status: 400 });

  const info = db.prepare('DELETE FROM watchlists WHERE id = ?').run(Number(id));
  return NextResponse.json({ deleted: info.changes });
}
