/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — Persistence Layer (SQLite via node:sqlite)
 *
 *  Single-user local server → no separate DB container. Uses Node's
 *  built-in SQLite (Node ≥ 22.5, behind --experimental-sqlite, which is
 *  set via NODE_OPTIONS in docker-compose). The DB file lives on a mounted
 *  volume so it survives image rebuilds.
 *
 *  Two tables back the server-side capabilities:
 *    events      → temporal replay + alert dedup (the core primitive)
 *    watchlists  → saved areas-of-interest + alert rules
 *
 *  (The intel notebook lives client-side — personal, single-user, no need
 *   for server state — so there is intentionally no `notes` table here.)
 * ═══════════════════════════════════════════════════════════════
 */

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const DB_PATH = process.env.OSIRIS_DB_PATH || './data/osiris.db';

let db: DatabaseSync | null = null;
let openFailed = false;

/** Lazily-opened singleton handle. Returns null if the DB can't be opened. */
export function getDb(): DatabaseSync | null {
  if (db) return db;
  if (openFailed) return null;
  try {
    mkdirSync(dirname(DB_PATH), { recursive: true });
    db = new DatabaseSync(DB_PATH);
    db.exec('PRAGMA journal_mode = WAL;');
    return db;
  } catch (e) {
    openFailed = true;
    console.error('[osiris-db] failed to open', DB_PATH, e);
    return null;
  }
}

const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         TEXT NOT NULL DEFAULT (datetime('now')),   -- when the event happened (UTC)
  layer      TEXT NOT NULL,                              -- 'news' | 'seismic' | 'aviation' | ...
  kind       TEXT,                                       -- optional subtype
  title      TEXT,
  severity   TEXT,                                       -- LOW | MODERATE | ELEVATED | HIGH | CRITICAL
  lat        REAL,
  lng        REAL,
  payload    TEXT NOT NULL DEFAULT '{}',                 -- JSON string of the original record
  dedup_key  TEXT UNIQUE,                                -- natural id; ON CONFLICT => "already seen"
  created_at TEXT NOT NULL DEFAULT (datetime('now'))     -- when we ingested it
);
CREATE INDEX IF NOT EXISTS events_ts_idx       ON events (ts DESC);
CREATE INDEX IF NOT EXISTS events_layer_ts_idx ON events (layer, ts DESC);

CREATE TABLE IF NOT EXISTS watchlists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  -- Bounding box of the area of interest (null = global).
  min_lat     REAL,
  min_lng     REAL,
  max_lat     REAL,
  max_lng     REAL,
  -- Rule filters, JSON, e.g. { "layers": ["seismic"], "min_severity": "HIGH",
  --                           "center": { "lat": 39.95, "lng": -75.16 }, "radius_km": 500 }
  rules       TEXT NOT NULL DEFAULT '{}',
  webhook_url TEXT,                                      -- per-watchlist override of ALERT_WEBHOOK_URL
  enabled     INTEGER NOT NULL DEFAULT 1,                -- 0/1
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS oracle_runs (
  id          TEXT PRIMARY KEY,
  ts          TEXT NOT NULL DEFAULT (datetime('now')),
  model       TEXT NOT NULL,
  status      TEXT NOT NULL,
  event_count INTEGER NOT NULL DEFAULT 0,
  world       TEXT NOT NULL DEFAULT 'null',
  predictions TEXT NOT NULL DEFAULT '[]',
  error       TEXT
);
CREATE INDEX IF NOT EXISTS oracle_runs_ts_idx ON oracle_runs (ts DESC);

CREATE TABLE IF NOT EXISTS prediction_scores (
  row_id          INTEGER PRIMARY KEY AUTOINCREMENT,
  prediction_id   TEXT NOT NULL,
  run_id          TEXT NOT NULL,
  ts              TEXT NOT NULL DEFAULT (datetime('now')),  -- when the prediction was made
  horizon         TEXT NOT NULL,
  statement       TEXT NOT NULL,
  persona         TEXT NOT NULL,                            -- 'oracle' (consensus/base) or a swarm persona name
  probability     REAL NOT NULL,
  resolved        INTEGER NOT NULL DEFAULT 0,                -- 0/1
  outcome         INTEGER,                                   -- 0/1 once resolved, else NULL
  resolved_at     TEXT,
  resolution_note TEXT,
  UNIQUE (prediction_id, persona)
);
CREATE INDEX IF NOT EXISTS prediction_scores_persona_idx ON prediction_scores (persona, resolved);
CREATE INDEX IF NOT EXISTS prediction_scores_ts_idx ON prediction_scores (ts);
`;

let migrated = false;

/** Apply the schema. Idempotent (CREATE … IF NOT EXISTS), safe on every boot. */
export function runMigrations(): void {
  const d = getDb();
  if (!d) throw new Error('[osiris-db] database unavailable');
  if (migrated) return;
  d.exec(SCHEMA);
  migrated = true;
}

/** Safe JSON parse for TEXT columns; falls back to a default on bad data. */
export function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return (raw as T) ?? fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
