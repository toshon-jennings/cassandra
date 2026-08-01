import { NextRequest, NextResponse } from 'next/server';
import { buildAgentSnapshot, getCachedSnapshot, type WorldBrief } from '@/lib/world-state';
import {
  getOracleState,
  setOracleGenerating,
  setOracleModel,
  setOracleRun,
  type OracleAgentView,
  type OraclePrediction,
  type OracleRun,
} from '@/lib/oracle-store';
import { recordPredictionScores, resolvePrediction, getScorecard } from '@/lib/oracle-scorecard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const HORIZONS = ['24h', 'week', 'month', 'year'] as const;

/**
 * The swarm — each prediction is re-judged by four specialist personas, each
 * reasoning through its own lens. Personas can be assigned distinct local
 * Ollama models via SWARM_MODELS="Strategist:llama3.1:70b,Skeptic:qwen3:8b";
 * unconfigured personas fall back to the oracle's globally selected model.
 * A persona call failing (bad model, timeout) just drops that persona's
 * vote for the run rather than failing the whole prediction — the swarm is
 * an enhancement layered on the base forecast, never a hard dependency.
 */
const PERSONAS = [
  { name: 'Strategist', lens: 'geopolitics, armed conflict, diplomacy, state actors' },
  { name: 'Economist', lens: 'markets, energy, commodities, the macro economy' },
  { name: 'Naturalist', lens: 'disasters, seismic activity, severe weather, climate, public health' },
  { name: 'Skeptic', lens: 'base rates and the null hypothesis — the calibration brake on hype' },
] as const;

const SPLIT_THRESHOLD = 0.2; // 20-point spread between highest/lowest persona vote

function swarmModelFor(persona: string): string | null {
  const raw = process.env.SWARM_MODELS || '';
  for (const pair of raw.split(',')) {
    const [name, ...modelParts] = pair.split(':');
    if (name?.trim().toLowerCase() === persona.toLowerCase()) {
      const model = modelParts.join(':').trim();
      return model || null;
    }
  }
  return null;
}

function config() {
  return {
    llm_base_url: (process.env.OSIRIS_ORACLE_BASE_URL || process.env.LLM_BASE_URL || 'http://localhost:11434/v1').replace(/\/$/, ''),
    llm_api_key: process.env.OSIRIS_ORACLE_API_KEY || process.env.LLM_API_KEY || 'ollama',
    request_timeout: Number(process.env.OSIRIS_ORACLE_TIMEOUT_SEC || process.env.ORACLE_TIMEOUT_SEC || 300),
    predictions_per_horizon: Number(process.env.OSIRIS_ORACLE_PREDICTIONS_PER_HORIZON || process.env.PREDICTIONS_PER_HORIZON || 3),
    // A persona judges every prediction in one call, so this budget has to cover
    // a note per prediction *plus* whatever a reasoning model spends thinking —
    // that hidden spend lands in the same completion budget but never reaches
    // message.content. Too low and the persona returns nothing and its vote is
    // silently dropped.
    swarm_max_tokens: Number(process.env.OSIRIS_ORACLE_SWARM_MAX_TOKENS || 3000),
  };
}

function statePayload() {
  const state = getOracleState();
  return {
    config: { ...config(), llm_api_key: state.model ? 'configured' : '' },
    generating: state.generating,
    last_run_ms: state.lastRun?.ts || null,
    world: state.lastRun?.world || null,
    predictions: state.lastRun?.predictions || [],
    runs: state.lastRun ? [state.lastRun] : [],
  };
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const path = (await ctx.params).path?.join('/') || 'health';
  if (path === 'health') return NextResponse.json({ status: 'ok', service: 'osiris-oracle', config: publicConfig() });
  if (path === 'config') return NextResponse.json(publicConfig());
  if (path === 'links') return links();
  if (path === 'models') return models();
  if (path === 'state') return NextResponse.json(statePayload());
  if (path === 'state/stream') return stream();
  if (path === 'predictions') return predictions(request);
  if (path === 'world') return world(request);
  if (path === 'scorecard') return NextResponse.json(getScorecard());
  return NextResponse.json({ error: 'Unknown oracle path' }, { status: 404 });
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const path = (await ctx.params).path?.join('/') || '';
  if (path === 'predict') return predict(request);
  if (path === 'chat') return chat(request);
  if (path === 'model') return model(request);
  if (path === 'resolve') return resolve(request);
  if (path === 'loop') return NextResponse.json({ loop_enabled: false, note: 'Looping is reserved for the worker service.' });
  return NextResponse.json({ error: 'Unknown oracle path' }, { status: 404 });
}

async function resolve(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const predictionId = String(body.predictionId || '').trim();
  if (!predictionId || typeof body.outcome !== 'boolean') {
    return NextResponse.json({ error: 'provide predictionId and boolean outcome' }, { status: 400 });
  }
  const result = resolvePrediction(predictionId, body.outcome, body.note ? String(body.note).slice(0, 300) : undefined);
  return NextResponse.json({ ...result, scorecard: getScorecard() });
}

function publicConfig() {
  const state = getOracleState();
  const cfg = config();
  return {
    llm_base_url: cfg.llm_base_url,
    llm_model: state.model,
    horizons: HORIZONS,
    predictions_per_horizon: cfg.predictions_per_horizon,
  };
}

async function links() {
  const cfg = config();
  const [modelsOk] = await Promise.allSettled([
    fetch(`${cfg.llm_base_url}/models`, {
      headers: { Authorization: `Bearer ${cfg.llm_api_key}` },
      signal: AbortSignal.timeout(4000),
    }),
  ]);
  const state = getOracleState();
  return NextResponse.json({
    engine: true,
    osiris: true,
    oracle: modelsOk.status === 'fulfilled' && modelsOk.value.status < 500,
    model: state.model,
    generating: state.generating,
    prediction_count: state.lastRun?.predictions.length || 0,
    last_run_ms: state.lastRun?.ts || null,
  });
}

async function models() {
  const cfg = config();
  try {
    const res = await fetch(`${cfg.llm_base_url}/models`, {
      headers: { Authorization: `Bearer ${cfg.llm_api_key}` },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`models ${res.status}`);
    const data = await res.json();
    const names = (data.data || [])
      .map((item: { id?: unknown }) => item.id)
      .filter((name: unknown): name is string => typeof name === 'string' && !name.toLowerCase().includes('embed'))
      .sort();
    const state = getOracleState();
    if (names.length && !names.includes(state.model)) setOracleModel(names[0]);
    return NextResponse.json({ models: names, current: getOracleState().model });
  } catch (error) {
    return NextResponse.json({ models: [], current: getOracleState().model, error: String(error) }, { status: 502 });
  }
}

function predictions(request: NextRequest) {
  const state = getOracleState();
  const horizon = request.nextUrl.searchParams.get('horizon');
  const minProbability = Number(request.nextUrl.searchParams.get('min_probability') || 0);
  const out = (state.lastRun?.predictions || []).filter((prediction) => {
    if (horizon && prediction.horizon !== horizon) return false;
    return prediction.probability >= minProbability;
  });
  return NextResponse.json({ predictions: out, horizons: HORIZONS, world: state.lastRun?.world || null });
}

async function world(request: NextRequest) {
  const snapshot = await getCachedSnapshot(request.nextUrl.origin);
  return NextResponse.json(snapshot.world);
}

function stream() {
  const encoder = new TextEncoder();
  const streamBody = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(`data: ${JSON.stringify({ kind: 'snapshot', payload: statePayload() })}\n\n`));
      const timer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ kind: 'snapshot', payload: statePayload() })}\n\n`));
        } catch {
          clearInterval(timer);
        }
      }, 15000);
    },
  });
  return new Response(streamBody, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}

async function model(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const name = String(body.model || '').trim();
  if (!name) return NextResponse.json({ error: 'provide model' }, { status: 400 });
  setOracleModel(name);
  return NextResponse.json({ model: getOracleState().model });
}

async function predict(request: NextRequest) {
  const state = getOracleState();
  if (state.generating) return NextResponse.json({ status: 'already running' });
  const run: OracleRun = {
    id: `run-${Date.now()}`,
    ts: Date.now(),
    model: state.model,
    status: 'started',
    event_count: 0,
    world: null,
    predictions: [],
  };
  setOracleGenerating(true);
  try {
    const snapshot = await buildAgentSnapshot(request.nextUrl.origin);
    run.event_count = snapshot.event_count;
    run.world = snapshot.world;
    const text = await complete([
      { role: 'system', content: 'You are CASSANDRA Oracle, a local forecasting analyst. Use only the supplied live OSINT snapshot. Output strictly JSON.' },
      { role: 'user', content: predictionPrompt(snapshot.world) },
    ], 1800);
    let parsed: OraclePrediction[];
    try {
      parsed = parsePredictions(text);
    } catch {
      parsed = fallbackPredictions(snapshot.world);
    }
    try {
      parsed = await runSwarmDeliberation(parsed, snapshot.world);
    } catch (error) {
      console.warn('[osiris-oracle] swarm deliberation failed, keeping base predictions:', error instanceof Error ? error.message : error);
    }
    run.status = 'done';
    run.ts = Date.now();
    run.predictions = parsed;
    setOracleRun(run);
    recordPredictionScores(run);
    return NextResponse.json({ status: 'done', run, predictions: parsed, world: snapshot.world });
  } catch (error) {
    run.status = 'error';
    run.ts = Date.now();
    run.error = error instanceof Error ? error.message : String(error);
    setOracleRun(run);
    return NextResponse.json({ status: 'error', error: run.error, run }, { status: 502 });
  } finally {
    setOracleGenerating(false);
  }
}

async function chat(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const message = String(body.message || '').trim();
  if (!message) return NextResponse.json({ error: 'provide message' }, { status: 400 });
  const state = getOracleState();
  let world = state.lastRun?.world as WorldBrief | undefined;
  if (!world) {
    const snapshot = await getCachedSnapshot(request.nextUrl.origin);
    world = snapshot.world;
  }
  const predictionsText = (state.lastRun?.predictions || [])
    .slice(0, 24)
    .map((prediction) => `- [${prediction.horizon}] ${Math.round(prediction.probability * 100)}% ${prediction.statement} - ${prediction.reasoning}`)
    .join('\n');
  const answer = await complete([
    {
      role: 'system',
      content: 'You are CASSANDRA Oracle. Answer concisely using only the supplied live world snapshot and current forecasts. State uncertainty when data is thin.',
    },
    {
      role: 'user',
      content: `=== LIVE WORLD SNAPSHOT ===\n${world.text}\n\n=== CURRENT FORECASTS ===\n${predictionsText || '(none yet)'}\n\nQUESTION: ${message}`,
    },
  ], 900);
  return NextResponse.json({ answer, model: state.model });
}

function predictionPrompt(world: WorldBrief) {
  const cfg = config();
  return `=== LIVE CASSANDRA WORLD SNAPSHOT (${world.event_count} signals) ===
${world.text}

Give ${cfg.predictions_per_horizon} concrete predictions for each horizon: 24h, week, month, year.
Each prediction must be specific, plausible, and grounded in the snapshot.
Return ONLY a JSON array. Each element exactly:
{"statement":"specific predicted event","horizon":"24h|week|month|year","probability":0-100,"reasoning":"one sentence grounded in the snapshot","location":"place name","lat":number|null,"lng":number|null}
No markdown. No prose outside JSON. If data is thin, still return calibrated best-effort JSON with lower probabilities.`;
}

async function complete(messages: Array<{ role: string; content: string }>, maxTokens: number, modelOverride?: string) {
  const cfg = config();
  const state = getOracleState();
  const res = await fetch(`${cfg.llm_base_url}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.llm_api_key}`,
    },
    body: JSON.stringify({
      model: modelOverride || state.model,
      messages,
      temperature: Number(process.env.OSIRIS_ORACLE_TEMPERATURE || process.env.ORACLE_TEMPERATURE || 0.45),
      max_tokens: maxTokens,
    }),
    signal: AbortSignal.timeout(cfg.request_timeout * 1000),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`oracle ${res.status}: ${detail.slice(0, 200)}`);
  }
  const data = await res.json();
  return String(data?.choices?.[0]?.message?.content || '');
}

function swarmPersonaPrompt(persona: (typeof PERSONAS)[number], predictions: OraclePrediction[], world: WorldBrief) {
  const list = predictions
    .map((p) => `{"id":"${p.id}","statement":${JSON.stringify(p.statement)},"horizon":"${p.horizon}","initial_probability":${Math.round(p.probability * 100)}}`)
    .join('\n');
  // Condensed grounding, not the full world.text: personas judge predictions
  // already drafted from the full snapshot, so a top-events digest is enough
  // context — keeps 4 parallel persona calls fast instead of repeating the
  // full multi-thousand-character brief 4 more times.
  const digest = world.top_events.slice(0, 20).join('\n- ');
  return `=== TOP LIVE SIGNALS (${world.event_count} total tracked) ===
- ${digest}

=== CANDIDATE PREDICTIONS TO JUDGE ===
${list}

You are the ${persona.name}, reasoning through the lens of: ${persona.lens}.
For EACH prediction above, give your own probability estimate (0-100) and a one-to-two sentence argument from your lens — agree, revise, or dissent from the initial probability as your expertise dictates.
Return ONLY a JSON array, one element per prediction, exactly:
{"id":"<matching id>","probability":0-100,"note":"one-to-two sentence argument from your lens"}
No markdown. No prose outside JSON.`;
}

async function runSwarmDeliberation(predictions: OraclePrediction[], world: WorldBrief): Promise<OraclePrediction[]> {
  if (!predictions.length) return predictions;

  const votesByPersona = await Promise.allSettled(
    PERSONAS.map(async (persona) => {
      const text = await complete(
        [
          { role: 'system', content: `You are one voice in CASSANDRA Oracle's council of specialist forecasters. Stay strictly within your assigned lens. Output strictly JSON.` },
          { role: 'user', content: swarmPersonaPrompt(persona, predictions, world) },
        ],
        config().swarm_max_tokens,
        swarmModelFor(persona.name) || undefined,
      );
      const votes = new Map<string, { probability: number; note: string }>();
      for (const chunk of extractObjects(text)) {
        try {
          const item = JSON.parse(chunk);
          if (!item?.id) continue;
          const raw = Number(item.probability ?? 50);
          const probability = Math.max(0, Math.min(1, raw > 1 ? raw / 100 : raw));
          votes.set(String(item.id), { probability, note: String(item.note || '').trim().slice(0, 400) });
        } catch {
          // skip malformed vote
        }
      }
      return { persona: persona.name, votes };
    }),
  );

  return predictions.map((prediction) => {
    const agents: OracleAgentView[] = [];
    for (const result of votesByPersona) {
      if (result.status !== 'fulfilled') continue;
      const vote = result.value.votes.get(prediction.id);
      if (!vote) continue;
      agents.push({ name: result.value.persona, probability: Math.round(vote.probability * 100) / 100, note: vote.note });
    }
    if (!agents.length) return prediction; // swarm produced nothing usable — keep the base prediction untouched
    const consensus = agents.reduce((sum, a) => sum + a.probability, 0) / agents.length;
    const spread = Math.max(...agents.map((a) => a.probability)) - Math.min(...agents.map((a) => a.probability));
    return {
      ...prediction,
      base_probability: prediction.probability,
      probability: Math.round(consensus * 100) / 100,
      split: spread >= SPLIT_THRESHOLD,
      agents,
    };
  });
}

function parsePredictions(text: string): OraclePrediction[] {
  const objects = extractObjects(text);
  const predictions: OraclePrediction[] = [];
  for (const chunk of objects) {
    try {
      const item = JSON.parse(chunk);
      if (!item?.statement) continue;
      const probabilityRaw = Number(item.probability ?? 50);
      const probability = Math.max(0, Math.min(1, probabilityRaw > 1 ? probabilityRaw / 100 : probabilityRaw));
      const horizon = normalizeHorizon(String(item.horizon || 'week'));
      predictions.push({
        id: `pred-${Date.now()}-${predictions.length}`,
        statement: String(item.statement).trim().slice(0, 320),
        horizon,
        probability: Math.round(probability * 100) / 100,
        reasoning: String(item.reasoning || '').trim().slice(0, 500),
        location: String(item.location || '').trim().slice(0, 100),
        lat: numericOrNull(item.lat, -90, 90),
        lng: numericOrNull(item.lng, -180, 180),
        base_probability: null,
        split: false,
        agents: [],
        ts: Date.now(),
      });
    } catch {
      // skip malformed model chunks
    }
  }
  if (!predictions.length) throw new Error('No predictions parsed from oracle response');
  return predictions;
}

function fallbackPredictions(world: WorldBrief): OraclePrediction[] {
  const seeds = diversifyPredictionSeeds(world.top_events);
  const labels: Record<OraclePrediction['horizon'], string> = {
    '24h': 'the next 24 hours',
    week: 'the next week',
    month: 'the next month',
    year: 'the next year',
  };
  const out: OraclePrediction[] = [];
  HORIZONS.forEach((horizon, horizonIndex) => {
    const horizonSeeds = seeds.slice(horizonIndex * 2, horizonIndex * 2 + 2);
    for (const seed of horizonSeeds.length ? horizonSeeds : seeds.slice(0, 1)) {
      out.push({
        id: `pred-fallback-${Date.now()}-${out.length}`,
        statement: `${seed} remains a priority watch item over ${labels[horizon]}.`,
        horizon,
        probability: horizon === '24h' ? 0.58 : horizon === 'week' ? 0.55 : 0.5,
        reasoning: 'Fallback generated from a diversified set of high-salience live CASSANDRA signals because the local model did not return parseable JSON.',
        location: '',
        lat: null,
        lng: null,
        base_probability: null,
        split: false,
        agents: [],
        ts: Date.now(),
      });
    }
  });
  return out;
}

function diversifyPredictionSeeds(topEvents: string[]) {
  const seen = new Set<string>();
  const unique = topEvents.filter((event) => {
    const key = event.toLowerCase().replace(/\s+/g, ' ').trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const fallbackSeeds = [
    'Global conflict and infrastructure risk',
    'Market and crypto volatility',
    'Public health and displacement pressure',
    'Severe weather and natural hazard exposure',
    'Civil unrest and censorship indicators',
    'Food security and poverty stress',
    'Cyber and network threat activity',
    'Frontline control and geopolitical escalation',
  ];
  for (const seed of fallbackSeeds) {
    if (unique.length >= HORIZONS.length * 2) break;
    unique.push(seed);
  }
  return unique.slice(0, HORIZONS.length * 2);
}

function extractObjects(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaping = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaping) escaping = false;
      else if (ch === '\\') escaping = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

function normalizeHorizon(raw: string): OraclePrediction['horizon'] {
  const value = raw.toLowerCase();
  if (value.includes('24') || value.includes('day') || value.includes('hour')) return '24h';
  if (value.includes('month')) return 'month';
  if (value.includes('year')) return 'year';
  return 'week';
}

function numericOrNull(value: unknown, min: number, max: number) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return null;
  return parsed;
}
