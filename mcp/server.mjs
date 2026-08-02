#!/usr/bin/env node
/**
 * ═══════════════════════════════════════════════════════════════
 *  CASSANDRA — MCP server (stdio)
 *
 *  Exposes Cassandra's agent API as native MCP tools, so Claude Code /
 *  Claude Desktop / any MCP client can read the live world state and the
 *  oracle's forecasts without being hand-fed endpoints.
 *
 *  Every tool is a thin call to an existing REST route — no business
 *  logic lives here. Cassandra must already be running; point at it with
 *  CASSANDRA_URL (default http://localhost:4000, the port pinned in
 *  package.json; in Docker the published port is OSIRIS_PORT).
 *
 *    claude mcp add --scope user cassandra -- node /path/to/cassandra/mcp/server.mjs
 *
 *  Plain .mjs rather than .ts on purpose: this runs as its own process
 *  outside the Next build, and `node` alone can start it — a TS entry
 *  would put a transpiler in the MCP launch path for no gain.
 * ═══════════════════════════════════════════════════════════════
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const BASE = (process.env.CASSANDRA_URL || 'http://localhost:4000').replace(/\/$/, '');

/** Oracle runs are slow on local CPU inference — mirrors OSIRIS_ORACLE_TIMEOUT_SEC. */
const PREDICT_TIMEOUT_MS = Number(process.env.CASSANDRA_MCP_TIMEOUT_SEC || 300) * 1000;
const READ_TIMEOUT_MS = 60_000;

const HORIZONS = ['24h', 'week', 'month', 'year'];

/**
 * Call a Cassandra route and hand the JSON back verbatim. Failures come
 * back as tool errors rather than throwing, so the agent can react to a
 * dead server instead of the whole call blowing up.
 */
async function call(path, { method = 'GET', body, timeoutMs = READ_TIMEOUT_MS } = {}) {
  const url = `${BASE}${path}`;
  try {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    if (!res.ok) return fail(`${method} ${path} → HTTP ${res.status}\n${text.slice(0, 500)}`);
    return { content: [{ type: 'text', text }] };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return fail(`${method} ${path} failed: ${reason}\nIs Cassandra running at ${BASE}? Set CASSANDRA_URL if it listens elsewhere.`);
  }
}

function fail(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

const server = new McpServer({ name: 'cassandra', version: '0.4.0' });

server.registerTool(
  'world_brief',
  {
    title: 'World brief',
    description:
      'The whole live state of the planet in one call — a prose summary, events grouped by domain with coordinates, active domains, and the oracle\'s current forecasts. Start here for situational awareness before reasoning about world events.',
    inputSchema: {
      limit: z.number().int().min(1).max(500).optional().describe('Max events to include (default 260).'),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ limit }) => call(`/api/agent/view${limit ? `?limit=${limit}` : ''}`),
);

server.registerTool(
  'get_predictions',
  {
    title: 'Get predictions',
    description:
      'Cassandra\'s current forecasts, optionally filtered. Each carries a probability, reasoning, location, and the per-persona swarm votes (with a split flag when the personas disagree by 20+ points). Reads the last completed run — cheap, does not trigger a new one.',
    inputSchema: {
      horizon: z.enum(HORIZONS).optional().describe('Only forecasts for this horizon.'),
      min_probability: z.number().min(0).max(1).optional().describe('Drop forecasts below this probability (0–1).'),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ horizon, min_probability }) => {
    const q = new URLSearchParams();
    if (horizon) q.set('horizon', horizon);
    if (min_probability != null) q.set('min_probability', String(min_probability));
    const qs = q.toString();
    return call(`/api/oracle/predictions${qs ? `?${qs}` : ''}`);
  },
);

server.registerTool(
  'get_events',
  {
    title: 'Get events',
    description:
      'Query live world events with filters, instead of pulling the whole world via world_brief and filtering yourself. Returns events most-salient first, each with coordinates and a timestamp. The reply also carries domains_available and sources_available — call it with no arguments first to discover what you can filter on.',
    inputSchema: {
      domain: z.string().optional().describe('Only this domain/category, e.g. "conflict", "seismic", "markets".'),
      source: z.string().optional().describe('Only this feed source, e.g. "usgs", "gdelt", "polymarket".'),
      min_salience: z.number().min(0).max(1).optional().describe('Drop events below this salience (0–1). ~0.7 is "notable".'),
      since: z.number().int().optional().describe('Only events at or after this epoch-milliseconds timestamp.'),
      limit: z.number().int().min(1).max(500).optional().describe('Max events to return (default 100).'),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ domain, source, min_salience, since, limit }) => {
    const q = new URLSearchParams();
    if (domain) q.set('domain', domain);
    if (source) q.set('source', source);
    if (min_salience != null) q.set('min_salience', String(min_salience));
    if (since != null) q.set('since', String(since));
    if (limit != null) q.set('limit', String(limit));
    const qs = q.toString();
    return call(`/api/agent/events${qs ? `?${qs}` : ''}`);
  },
);

server.registerTool(
  'ask_oracle',
  {
    title: 'Ask the oracle',
    description:
      'Ask a free-form question answered against the live world snapshot and current forecasts. Use for questions the structured tools do not cover; prefer world_brief when you just need the raw state.',
    inputSchema: {
      message: z.string().min(1).describe('The question to ground in live world data.'),
    },
    annotations: { readOnlyHint: true },
  },
  async ({ message }) => call('/api/oracle/chat', { method: 'POST', body: { message } }),
);

server.registerTool(
  'get_scorecard',
  {
    title: 'Forecast scorecard',
    description:
      'The oracle\'s track record — Brier score, resolved and pending counts, broken out per persona. Use it to weigh how much to trust a forecast. Note that only 24h forecasts auto-resolve, via a keyword-overlap heuristic against Cassandra\'s own event log, not external ground truth.',
    annotations: { readOnlyHint: true },
  },
  async () => call('/api/oracle/scorecard'),
);

server.registerTool(
  'predict_now',
  {
    title: 'Run a new forecast',
    description:
      'Trigger a fresh forecasting run: re-reads every feed, then polls the persona swarm. SLOW — minutes on local CPU inference, and it blocks until done. Only call when the cached forecasts from get_predictions are too stale; returns {status: "already running"} if a run is in flight.',
    annotations: { readOnlyHint: false },
  },
  async () => call('/api/oracle/predict', { method: 'POST', timeoutMs: PREDICT_TIMEOUT_MS }),
);

server.registerTool(
  'resolve_prediction',
  {
    title: 'Resolve a prediction',
    description:
      'Manually grade a forecast as having happened or not, which overrides every persona row for it and feeds the scorecard. Use for week/month/year forecasts, which never auto-resolve, or to correct a bad 24h auto-resolution.',
    inputSchema: {
      predictionId: z.string().min(1).describe('The prediction id (the `id` field from get_predictions).'),
      outcome: z.boolean().describe('true if the predicted event happened, false if it did not.'),
      note: z.string().max(300).optional().describe('Optional rationale, stored with the resolution.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ predictionId, outcome, note }) =>
    call('/api/oracle/resolve', { method: 'POST', body: { predictionId, outcome, note } }),
);

const transport = new StdioServerTransport();
await server.connect(transport);
