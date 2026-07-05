import { getDb, runMigrations, parseJson } from './db';

export type OracleAgentView = {
  name: string;
  probability: number;
  note?: string;
};

export type OraclePrediction = {
  id: string;
  statement: string;
  horizon: '24h' | 'week' | 'month' | 'year';
  probability: number;
  reasoning: string;
  location?: string;
  lat?: number | null;
  lng?: number | null;
  agents?: OracleAgentView[];
  base_probability?: number | null;
  split?: boolean;
  ts: number;
};

export type OracleRun = {
  id: string;
  ts: number;
  model: string;
  status: 'started' | 'done' | 'error';
  event_count: number;
  world: unknown;
  predictions: OraclePrediction[];
  error?: string;
};

type OracleState = {
  model: string;
  generating: boolean;
  lastRun: OracleRun | null;
};

type OracleRunRow = {
  id: string;
  epoch: number | string;
  model: string;
  status: OracleRun['status'];
  event_count: number | string;
  world: string;
  predictions: string;
  error?: string | null;
};

const globalForOracle = globalThis as unknown as {
  osirisOracleState?: OracleState;
};

function defaultModel() {
  return process.env.OSIRIS_ORACLE_MODEL || process.env.LLM_MODEL || 'llama3.1';
}

export function getOracleState(): OracleState {
  if (!globalForOracle.osirisOracleState) {
    globalForOracle.osirisOracleState = {
      model: defaultModel(),
      generating: false,
      lastRun: loadLatestRun(),
    };
  }
  return globalForOracle.osirisOracleState;
}

export function setOracleModel(model: string) {
  getOracleState().model = model;
}

export function setOracleGenerating(generating: boolean) {
  getOracleState().generating = generating;
}

export function setOracleRun(run: OracleRun) {
  getOracleState().lastRun = run;
  persistRun(run);
}

function persistRun(run: OracleRun) {
  try {
    runMigrations();
    const db = getDb();
    if (!db) return;
    db.prepare(
      `INSERT OR REPLACE INTO oracle_runs (id, ts, model, status, event_count, world, predictions, error)
       VALUES (?, datetime(? / 1000, 'unixepoch'), ?, ?, ?, ?, ?, ?)`,
    ).run(
      run.id,
      run.ts,
      run.model,
      run.status,
      run.event_count,
      JSON.stringify(run.world || null),
      JSON.stringify(run.predictions || []),
      run.error || null,
    );
  } catch (error) {
    console.warn('[osiris-oracle] failed to persist run:', error instanceof Error ? error.message : error);
  }
}

function loadLatestRun(): OracleRun | null {
  try {
    runMigrations();
    const db = getDb();
    if (!db) return null;
    const row = db
      .prepare('SELECT id, strftime(\'%s\', ts) AS epoch, model, status, event_count, world, predictions, error FROM oracle_runs ORDER BY ts DESC LIMIT 1')
      .get() as OracleRunRow | undefined;
    if (!row) return null;
    return {
      id: row.id,
      ts: Number(row.epoch || 0) * 1000,
      model: row.model,
      status: row.status || 'done',
      event_count: Number(row.event_count || 0),
      world: parseJson(row.world, null),
      predictions: parseJson(row.predictions, []),
      error: row.error || undefined,
    };
  } catch {
    return null;
  }
}
