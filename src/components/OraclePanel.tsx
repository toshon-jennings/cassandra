'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { BarChart3, ChevronDown, Eye, Loader2, MapPin, MessageCircle, Send, Sparkles, Users } from 'lucide-react';

type Agent = {
  name: string;
  probability: number;
  note?: string;
};

type Prediction = {
  id: string;
  statement: string;
  horizon: '24h' | 'week' | 'month' | 'year';
  probability: number;
  reasoning: string;
  location?: string;
  lat?: number | null;
  lng?: number | null;
  agents?: Agent[];
  base_probability?: number | null;
  split?: boolean;
};

type OracleState = {
  generating?: boolean;
  last_run_ms?: number | null;
  world?: { event_count?: number; domains?: Record<string, number> } | null;
  predictions?: Prediction[];
  runs?: Array<{ status?: string; error?: string }>;
};

type Links = {
  oracle?: boolean;
  model?: string;
  prediction_count?: number;
};

type PersonaScore = {
  persona: string;
  brier_score: number | null;
  resolved_count: number;
  pending_count: number;
};

const HORIZONS: Array<{ key: Prediction['horizon']; label: string; color: string }> = [
  { key: '24h', label: 'NEXT 24 HOURS', color: 'var(--alert-red)' },
  { key: 'week', label: 'NEXT WEEK', color: 'var(--gold-primary)' },
  { key: 'month', label: 'NEXT MONTH', color: 'var(--cyan-primary)' },
  { key: 'year', label: 'NEXT YEAR', color: 'var(--text-secondary)' },
];

function timeAgo(ms?: number | null) {
  if (!ms) return 'NO RUN';
  const seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (seconds < 60) return `${seconds}s AGO`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m AGO`;
  return `${Math.floor(seconds / 3600)}h AGO`;
}

export default function OraclePanel({
  isMobile = false,
  onLocate,
}: {
  isMobile?: boolean;
  onLocate?: (lat: number, lng: number) => void;
}) {
  const [state, setState] = useState<OracleState>({});
  const [links, setLinks] = useState<Links>({});
  const [models, setModels] = useState<string[]>([]);
  const [modelOpen, setModelOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [chat, setChat] = useState<Array<{ role: 'user' | 'oracle'; content: string }>>([]);
  const [message, setMessage] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showScorecard, setShowScorecard] = useState(false);
  const [scorecard, setScorecard] = useState<PersonaScore[]>([]);

  const refresh = useCallback(async () => {
    try {
      const [stateRes, linksRes] = await Promise.all([
        fetch('/api/oracle/state', { cache: 'no-store' }),
        fetch('/api/oracle/links', { cache: 'no-store' }),
      ]);
      if (stateRes.ok) setState(await stateRes.json());
      if (linksRes.ok) setLinks(await linksRes.json());
    } catch {
      setLinks({});
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => { void refresh(); }, 0);
    const timer = setInterval(refresh, 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    fetch('/api/oracle/models', { cache: 'no-store' })
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        setModels(data?.models || []);
        if (data?.current) setLinks((prev) => ({ ...prev, model: data.current }));
      })
      .catch(() => setModels([]));
  }, []);

  const loadScorecard = useCallback(() => {
    fetch('/api/oracle/scorecard', { cache: 'no-store' })
      .then((res) => res.ok ? res.json() : null)
      .then((data) => setScorecard(data?.personas || []))
      .catch(() => setScorecard([]));
  }, []);

  useEffect(() => {
    if (showScorecard) loadScorecard();
  }, [showScorecard, loadScorecard]);

  const predict = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/oracle/predict', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (data?.run) setState((prev) => ({ ...prev, predictions: data.run.predictions, world: data.run.world, last_run_ms: data.run.ts, runs: [data.run] }));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const pickModel = async (model: string) => {
    setModelOpen(false);
    setLinks((prev) => ({ ...prev, model }));
    await fetch('/api/oracle/model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
    });
    await refresh();
  };

  const send = async () => {
    const text = message.trim();
    if (!text || chatBusy) return;
    setMessage('');
    setChat((prev) => [...prev, { role: 'user', content: text }]);
    setChatBusy(true);
    try {
      const res = await fetch('/api/oracle/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      const data = await res.json().catch(() => ({}));
      setChat((prev) => [...prev, { role: 'oracle', content: data.answer || data.error || 'Oracle unavailable.' }]);
    } catch {
      setChat((prev) => [...prev, { role: 'oracle', content: 'Oracle unavailable.' }]);
    } finally {
      setChatBusy(false);
    }
  };

  const predictions = useMemo(() => state.predictions || [], [state.predictions]);
  const domains = state.world?.domains || {};
  const lastError = state.runs?.slice(-1)[0]?.error;
  const hasModelChoices = models.length > 0;
  const grouped = useMemo(() => HORIZONS.map((horizon) => ({
    ...horizon,
    predictions: predictions.filter((prediction) => prediction.horizon === horizon.key).sort((a, b) => b.probability - a.probability),
  })), [predictions]);

  return (
    <motion.div
      initial={isMobile ? false : { opacity: 0, x: 20 }}
      animate={isMobile ? undefined : { opacity: 1, x: 0 }}
      exit={isMobile ? undefined : { opacity: 0, x: 20 }}
      className={`${isMobile ? 'flex flex-col' : 'glass-panel p-3 pointer-events-auto flex flex-col w-[360px] max-h-[82vh] overflow-hidden'}`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-3.5 h-3.5 text-[var(--gold-primary)]" />
          <span className="hud-text text-[12px] text-[var(--text-primary)]">ORACLE</span>
          <span className="gotham-tag" style={{ fontSize: 7, padding: '1px 5px' }}>LOCAL</span>
        </div>
        <div className="flex items-center gap-2">
          <span title={links.oracle ? 'Local model reachable' : 'Local model offline'} className="w-1.5 h-1.5 rounded-full" style={{ background: links.oracle ? 'var(--cyan-primary)' : 'var(--alert-red)' }} />
          <button
            onClick={() => setShowScorecard((open) => !open)}
            title="Persona calibration scorecard"
            className="p-1 rounded"
            style={{ background: showScorecard ? 'rgba(0,229,255,0.12)' : 'transparent', color: showScorecard ? 'var(--cyan-primary)' : 'var(--text-muted)' }}
          >
            <BarChart3 className="w-3 h-3" />
          </button>
          <button
            onClick={predict}
            disabled={busy || state.generating}
            className="flex items-center gap-1 text-[9px] font-mono font-bold px-2 py-1 rounded disabled:opacity-50"
            style={{ background: 'rgba(217,119,87,0.18)', color: 'var(--gold-primary)' }}
          >
            {(busy || state.generating) ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
            PREDICT
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 text-[8px] font-mono text-[var(--text-muted)] mb-2 px-1">
        <span>{state.world?.event_count ?? 0} SIGNALS · {Object.keys(domains).length} DOMAINS</span>
        <span>{timeAgo(state.last_run_ms)}</span>
      </div>

      {showScorecard && (
        <div className="mb-3 rounded-lg border border-[var(--border-secondary)] p-2" style={{ background: 'rgba(255,255,255,0.02)' }}>
          <div className="flex items-center gap-1.5 mb-1.5 text-[8px] font-mono text-[var(--text-muted)] tracking-wider">
            <BarChart3 className="w-3 h-3" /> CALIBRATION SCORECARD
          </div>
          {scorecard.length === 0 && (
            <div className="text-[8px] font-mono text-[var(--text-muted)] py-1">
              No resolved predictions yet. 24h-horizon forecasts self-resolve ~48h after each run.
            </div>
          )}
          {scorecard.map((score) => (
            <div key={score.persona} className="flex items-center justify-between gap-2 py-0.5">
              <span className="text-[8px] font-mono text-[var(--text-secondary)] tracking-wide">{score.persona.toUpperCase()}</span>
              <span className="text-[8px] font-mono text-[var(--text-muted)]">
                {score.brier_score != null ? `Brier ${score.brier_score.toFixed(3)}` : 'no resolved forecasts'} · {score.resolved_count} resolved, {score.pending_count} pending
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="relative mb-3">
        <button
          onClick={() => setModelOpen((open) => !open)}
          className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded border border-[var(--border-secondary)] text-[9px] font-mono text-[var(--text-secondary)] hover:border-[var(--border-active)]"
        >
          <span className="truncate">{links.model || 'llama3.1'}</span>
          <ChevronDown className="w-3 h-3 shrink-0" />
        </button>
        {modelOpen && (
          <div className="absolute left-0 right-0 top-full mt-1 z-[20] glass-panel p-1 max-h-44 overflow-y-auto styled-scrollbar">
            {!hasModelChoices && <div className="text-[8px] font-mono text-[var(--text-muted)] px-2 py-1">No local models reported</div>}
            {models.map((model) => (
              <button key={model} onClick={() => pickModel(model)} className="w-full text-left truncate px-2 py-1 rounded text-[9px] font-mono hover:bg-[var(--hover-accent)]" style={{ color: model === links.model ? 'var(--gold-primary)' : 'var(--text-secondary)' }}>
                {model}
              </button>
            ))}
          </div>
        )}
      </div>

      {lastError && (
        <div className="mb-2 rounded border border-[var(--alert-red)]/30 bg-[var(--alert-red)]/10 px-2 py-1.5 text-[9px] font-mono text-[var(--alert-red)]">
          {lastError}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto styled-scrollbar pr-1">
        {predictions.length === 0 && (
          <div className="text-center text-[10px] text-[var(--text-muted)] py-7 leading-relaxed">
            No forecast yet. Run a local prediction after Ollama is reachable.
          </div>
        )}
        {grouped.map((group) => group.predictions.length > 0 && (
          <div key={group.key} className="mb-3">
            <div className="flex items-center gap-1.5 mb-1">
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: group.color }} />
              <span className="text-[9px] font-mono tracking-widest" style={{ color: group.color }}>{group.label}</span>
            </div>
            {group.predictions.map((prediction) => {
              const hasSwarm = (prediction.agents?.length ?? 0) > 0;
              const isExpanded = expandedId === prediction.id;
              return (
              <div
                key={prediction.id}
                className="w-full text-left rounded-lg border border-[var(--border-secondary)] p-2 mb-1.5 hover:border-[var(--border-active)] transition-colors"
                style={{ background: 'rgba(255,255,255,0.02)' }}
              >
                <button
                  className="w-full text-left"
                  onClick={() => prediction.lat != null && prediction.lng != null && onLocate?.(prediction.lat, prediction.lng)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] text-[var(--text-primary)] leading-snug">{prediction.statement}</span>
                    <span className="text-[11px] font-mono font-bold shrink-0" style={{ color: group.color }}>{Math.round(prediction.probability * 100)}%</span>
                  </div>
                  <div className="h-1 rounded-full bg-[var(--hover-accent)] mt-1.5 overflow-hidden">
                    <div className="h-full rounded-full" style={{ width: `${Math.round(prediction.probability * 100)}%`, background: group.color }} />
                  </div>
                  {prediction.reasoning && <div className="text-[8px] font-mono text-[var(--text-muted)] mt-1 leading-relaxed">{prediction.reasoning}</div>}
                  {prediction.location && (
                    <div className="text-[8px] font-mono mt-1 flex items-center gap-1" style={{ color: group.color }}>
                      <MapPin className="w-2.5 h-2.5" /> {prediction.location}
                    </div>
                  )}
                </button>

                {hasSwarm && (
                  <>
                    <button
                      onClick={() => setExpandedId(isExpanded ? null : prediction.id)}
                      className="w-full flex items-center gap-1.5 mt-1.5 pt-1.5 border-t border-[var(--border-secondary)]"
                    >
                      <Users className="w-2.5 h-2.5 text-[var(--text-muted)]" />
                      <div className="flex-1 flex items-center gap-1">
                        {prediction.agents!.map((agent) => (
                          <span
                            key={agent.name}
                            title={`${agent.name}: ${Math.round(agent.probability * 100)}%`}
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ background: group.color, opacity: 0.35 + agent.probability * 0.65 }}
                          />
                        ))}
                      </div>
                      {prediction.split && (
                        <span className="text-[7px] font-mono font-bold tracking-wider px-1.5 py-0.5 rounded" style={{ color: 'var(--alert-red)', background: 'rgba(255,61,61,0.12)' }}>
                          SPLIT
                        </span>
                      )}
                      <ChevronDown className={`w-2.5 h-2.5 text-[var(--text-muted)] transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                    </button>
                    {isExpanded && (
                      <div className="mt-1.5 flex flex-col gap-1">
                        {prediction.agents!.map((agent) => (
                          <div key={agent.name} className="rounded px-1.5 py-1" style={{ background: 'rgba(255,255,255,0.02)' }}>
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[8px] font-mono font-bold tracking-wide" style={{ color: group.color }}>{agent.name.toUpperCase()}</span>
                              <span className="text-[9px] font-mono font-bold" style={{ color: group.color }}>{Math.round(agent.probability * 100)}%</span>
                            </div>
                            {agent.note && <div className="text-[8px] font-mono text-[var(--text-muted)] mt-0.5 leading-relaxed">{agent.note}</div>}
                          </div>
                        ))}
                        {prediction.base_probability != null && (
                          <div className="text-[7px] font-mono text-[var(--text-muted)] px-1 pt-0.5">
                            Initial oracle estimate: {Math.round(prediction.base_probability * 100)}% → consensus {Math.round(prediction.probability * 100)}%
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mt-2 border-t border-[var(--border-secondary)] pt-2">
        <div className="flex items-center gap-1.5 mb-1.5 text-[9px] font-mono text-[var(--text-muted)]">
          <MessageCircle className="w-3 h-3" /> ASK ORACLE
        </div>
        {chat.length > 0 && (
          <div className="max-h-32 overflow-y-auto styled-scrollbar flex flex-col gap-1.5 mb-2">
            {chat.slice(-4).map((item, index) => (
              <div key={index} className={`text-[9px] leading-relaxed rounded px-2 py-1 ${item.role === 'user' ? 'self-end' : 'self-start'}`} style={{ background: item.role === 'user' ? 'rgba(0,229,255,0.12)' : 'rgba(255,255,255,0.05)', color: 'var(--text-primary)' }}>
                {item.content}
              </div>
            ))}
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <input
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') send(); }}
            placeholder="Ask about the live world..."
            className="flex-1 min-w-0 rounded bg-[var(--hover-accent)] px-2 py-1.5 text-[10px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
          />
          <button onClick={send} disabled={chatBusy} className="p-1.5 rounded disabled:opacity-50" style={{ background: 'rgba(0,229,255,0.12)', color: 'var(--cyan-primary)' }}>
            {chatBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </motion.div>
  );
}
