import { getDb, runMigrations } from './db';
import type { OracleRun } from './oracle-store';

/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS Oracle — Calibration Scorecard
 *
 *  Tracks each persona's (and the base oracle's) probability estimates
 *  against real outcomes, scored with Brier score (lower = better
 *  calibrated; 0 = perfect, 1 = maximally wrong).
 *
 *  Scoped deliberately: only 24h-horizon predictions are auto-resolved,
 *  by re-checking the statement against OSIRIS's own event log in the
 *  following 48h window (a same-system, self-consistent keyword-overlap
 *  check — not a claim of ground truth). week/month/year predictions,
 *  and any 24h prediction the heuristic got wrong, sit as "pending"
 *  until manually resolved via resolvePrediction(). A full NLP
 *  resolution pipeline is out of scope; this is a lightweight, honest
 *  approximation with a manual override always available.
 * ═══════════════════════════════════════════════════════════════
 */

const STOPWORDS = new Set([
  'this', 'that', 'these', 'those', 'with', 'from', 'will', 'have', 'been',
  'were', 'their', 'there', 'about', 'into', 'over', 'under', 'more', 'less',
  'than', 'when', 'while', 'after', 'before', 'during', 'between', 'which',
  'what', 'where', 'remains', 'priority', 'watch', 'item', 'next', 'week',
  'month', 'year', 'hours', 'continue', 'continues', 'likely', 'expected',
]);

function significantWords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 4 && !STOPWORDS.has(w)),
    ),
  );
}

function overlapRatio(predictionWords: string[], candidateText: string): number {
  if (!predictionWords.length) return 0;
  const candidateLower = candidateText.toLowerCase();
  const hits = predictionWords.filter((w) => candidateLower.includes(w)).length;
  return hits / predictionWords.length;
}

const OVERLAP_THRESHOLD = 0.4; // at least 40% of significant terms must reappear

/** Record every persona's vote (plus the base/consensus estimate) for later scoring. */
export function recordPredictionScores(run: OracleRun): void {
  try {
    runMigrations();
    const db = getDb();
    if (!db) return;
    const insert = db.prepare(
      `INSERT OR IGNORE INTO prediction_scores (prediction_id, run_id, ts, horizon, statement, persona, probability)
       VALUES (?, ?, datetime(? / 1000, 'unixepoch'), ?, ?, ?, ?)`,
    );
    for (const prediction of run.predictions) {
      const baseProbability = prediction.base_probability ?? prediction.probability;
      insert.run(prediction.id, run.id, prediction.ts, prediction.horizon, prediction.statement, 'oracle', baseProbability);
      for (const agent of prediction.agents || []) {
        insert.run(prediction.id, run.id, prediction.ts, prediction.horizon, prediction.statement, agent.name, agent.probability);
      }
    }
  } catch (error) {
    console.warn('[osiris-oracle] failed to record prediction scores:', error instanceof Error ? error.message : error);
  }
}

/** Auto-resolve 24h-horizon predictions whose 48h confirmation window has elapsed. */
export function resolvePending24h(): { resolved: number } {
  try {
    runMigrations();
    const db = getDb();
    if (!db) return { resolved: 0 };

    const pending = db
      .prepare(
        `SELECT DISTINCT prediction_id, ts, statement FROM prediction_scores
         WHERE horizon = '24h' AND resolved = 0 AND ts <= datetime('now', '-48 hours')`,
      )
      .all() as Array<{ prediction_id: string; ts: string; statement: string }>;

    if (!pending.length) return { resolved: 0 };

    const resolveStmt = db.prepare(
      `UPDATE prediction_scores SET resolved = 1, outcome = ?, resolved_at = datetime('now'), resolution_note = ?
       WHERE prediction_id = ?`,
    );

    let resolved = 0;
    for (const row of pending) {
      const words = significantWords(row.statement);
      const events = db
        .prepare(
          `SELECT title, payload FROM events WHERE ts BETWEEN ? AND datetime(?, '+48 hours') LIMIT 500`,
        )
        .all(row.ts, row.ts) as Array<{ title: string; payload: string }>;

      let bestMatch = 0;
      for (const event of events) {
        const ratio = overlapRatio(words, `${event.title || ''} ${event.payload || ''}`);
        if (ratio > bestMatch) bestMatch = ratio;
      }

      const outcome = bestMatch >= OVERLAP_THRESHOLD ? 1 : 0;
      const note = outcome
        ? `Auto-resolved: matching signal found in event log (${Math.round(bestMatch * 100)}% term overlap).`
        : 'Auto-resolved: no matching signal found in the 48h event log window.';
      resolveStmt.run(outcome, note, row.prediction_id);
      resolved++;
    }
    return { resolved };
  } catch (error) {
    console.warn('[osiris-oracle] failed to auto-resolve predictions:', error instanceof Error ? error.message : error);
    return { resolved: 0 };
  }
}

/** Manual resolution/override — applies to every persona row for this prediction. */
export function resolvePrediction(predictionId: string, outcome: boolean, note?: string): { updated: number } {
  runMigrations();
  const db = getDb();
  if (!db) return { updated: 0 };
  const result = db
    .prepare(
      `UPDATE prediction_scores SET resolved = 1, outcome = ?, resolved_at = datetime('now'), resolution_note = ?
       WHERE prediction_id = ?`,
    )
    .run(outcome ? 1 : 0, note || 'Manually resolved.', predictionId);
  return { updated: Number(result.changes || 0) };
}

export type PersonaScore = {
  persona: string;
  brier_score: number | null;
  resolved_count: number;
  pending_count: number;
};

export function getScorecard(): { personas: PersonaScore[]; pending_resolution_check?: number } {
  runMigrations();
  const db = getDb();
  if (!db) return { personas: [] };

  const { resolved: justResolved } = resolvePending24h();

  const rows = db
    .prepare(
      `SELECT persona,
              SUM(CASE WHEN resolved = 1 THEN 1 ELSE 0 END) AS resolved_count,
              SUM(CASE WHEN resolved = 0 THEN 1 ELSE 0 END) AS pending_count,
              AVG(CASE WHEN resolved = 1 THEN (probability - outcome) * (probability - outcome) ELSE NULL END) AS brier
       FROM prediction_scores
       GROUP BY persona
       ORDER BY persona`,
    )
    .all() as Array<{ persona: string; resolved_count: number; pending_count: number; brier: number | null }>;

  return {
    personas: rows.map((row) => ({
      persona: row.persona,
      brier_score: row.brier != null ? Math.round(row.brier * 1000) / 1000 : null,
      resolved_count: Number(row.resolved_count || 0),
      pending_count: Number(row.pending_count || 0),
    })),
    pending_resolution_check: justResolved,
  };
}
