/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — AI Intelligence Analysis Endpoint (Multi-Provider)
 *  POST /api/ai/analyze
 *  Supports: OpenRouter, Anthropic, OpenAI, Gemini
 * ═══════════════════════════════════════════════════════════════
 */

import { NextRequest, NextResponse } from 'next/server';
import {
  analyzeIntelligence,
  type AIConfig,
  type AIProvider,
  type IntelligenceContext,
} from '@/lib/ai-engine';
import { getConfigForProvider } from '@/lib/env-key-store';

export const dynamic = 'force-dynamic';

/* ─────────────────────────────────────────────────────────────
   Rate Limiter — 5 requests per minute per IP
   ───────────────────────────────────────────────────────────── */

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const rateLimitMap = new Map<string, RateLimitEntry>();
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 60_000;

function checkRateLimit(ip: string): { allowed: boolean; remaining: number; resetIn: number } {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return { allowed: true, remaining: RATE_LIMIT_MAX - 1, resetIn: RATE_LIMIT_WINDOW_MS };
  }

  if (entry.count >= RATE_LIMIT_MAX) {
    return { allowed: false, remaining: 0, resetIn: entry.resetAt - now };
  }

  entry.count++;
  return { allowed: true, remaining: RATE_LIMIT_MAX - entry.count, resetIn: entry.resetAt - now };
}

// Periodic cleanup
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimitMap) {
    if (now > entry.resetAt) rateLimitMap.delete(ip);
  }
}, 120_000);

/* ─────────────────────────────────────────────────────────────
   Environment-based config detection
   ───────────────────────────────────────────────────────────── */

function getDefaultConfig(): AIConfig | null {
  // Check for OpenRouter
  const openRouterKey = process.env.OPENROUTER_API_KEY;
  if (openRouterKey) {
    return {
      provider: 'openrouter',
      apiKey: openRouterKey,
      model: process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001',
    };
  }

  // Check for Anthropic
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  if (anthropicKey) {
    return {
      provider: 'anthropic',
      apiKey: anthropicKey,
      model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-20250514',
    };
  }

  // Check for OpenAI
  const openaiKey = process.env.OPENAI_API_KEY;
  if (openaiKey) {
    return {
      provider: 'openai',
      apiKey: openaiKey,
      model: process.env.OPENAI_MODEL || 'gpt-4o',
    };
  }

  // Check for Gemini (legacy env var format)
  const geminiKeys: string[] = [];
  for (let i = 1; i <= 8; i++) {
    const key = process.env[`GEMINI_API_KEY_${i}`];
    if (key?.trim()) geminiKeys.push(key.trim());
  }
  if (geminiKeys.length > 0) {
    return {
      provider: 'gemini',
      apiKey: geminiKeys[Math.floor(Math.random() * geminiKeys.length)],
      model: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
    };
  }

  return null;
}

/* ─────────────────────────────────────────────────────────────
   Request / Response types
   ───────────────────────────────────────────────────────────── */

interface AnalyzeRequestBody {
  query: string;
  context: IntelligenceContext;
  provider?: string;
  model?: string;
  apiKey?: string;
}

interface AnalyzeResponse {
  analysis: string;
  model: string;
  provider: string;
  timestamp: string;
}

interface ErrorResponse {
  error: string;
  code: string;
  retryAfter?: number;
}

/* ─────────────────────────────────────────────────────────────
   POST Handler
   ───────────────────────────────────────────────────────────── */

export async function POST(
  request: NextRequest
): Promise<NextResponse<AnalyzeResponse | ErrorResponse>> {
  // Extract client IP
  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown';

  // Rate limit check
  const rateCheck = checkRateLimit(ip);
  if (!rateCheck.allowed) {
    return NextResponse.json(
      {
        error: 'Rate limit exceeded. Maximum 5 requests per minute.',
        code: 'RATE_LIMITED',
        retryAfter: Math.ceil(rateCheck.resetIn / 1000),
      },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.ceil(rateCheck.resetIn / 1000)),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(rateCheck.resetIn / 1000)),
        },
      }
    );
  }

  // Parse request body
  let body: AnalyzeRequestBody;
  try {
    body = (await request.json()) as AnalyzeRequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON in request body.', code: 'INVALID_BODY' },
      { status: 400 }
    );
  }

  if (!body.query || typeof body.query !== 'string' || body.query.trim().length === 0) {
    return NextResponse.json(
      { error: 'Query field is required and must be a non-empty string.', code: 'MISSING_QUERY' },
      { status: 400 }
    );
  }

  if (!body.context) {
    return NextResponse.json(
      { error: 'Intelligence context is required.', code: 'MISSING_CONTEXT' },
      { status: 400 }
    );
  }

  // Build config: request body > environment
  let config: AIConfig;

  if (body.apiKey && body.provider) {
    config = {
      provider: body.provider as AIProvider,
      apiKey: body.apiKey,
      model: body.model || getDefaultModel(body.provider as AIProvider),
    };
  } else {
    // Honor the UI-selected provider (key stays server-side); fall back to
    // whatever provider is configured in the environment.
    const envConfig = (body.provider && getConfigForProvider(body.provider)) || getDefaultConfig();
    if (!envConfig) {
      return NextResponse.json(
        {
          error: 'No AI provider configured. Set OPENROUTER_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY_1 in environment, or provide credentials in the settings panel.',
          code: 'NO_API_KEY',
        },
        { status: 503 }
      );
    }
    config = envConfig;
    // Allow request to override model
    if (body.model) config.model = body.model;
  }

  // Call AI
  try {
    const analysis = await analyzeIntelligence(config, body.context, body.query.trim());

    return NextResponse.json(
      {
        analysis,
        model: config.model,
        provider: config.provider,
        timestamp: new Date().toISOString(),
      },
      {
        headers: {
          'X-RateLimit-Remaining': String(rateCheck.remaining),
        },
      }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown AI API error';

    // Detect common error types across providers
    if (message.includes('API_KEY_INVALID') || message.includes('API key not valid') || message.includes('401')) {
      return NextResponse.json(
        { error: 'Invalid API key. Please check your configuration.', code: 'INVALID_KEY' },
        { status: 401 }
      );
    }

    if (message.includes('RESOURCE_EXHAUSTED') || message.includes('quota') || message.includes('429')) {
      return NextResponse.json(
        {
          error: 'API quota exhausted. Try again later or switch provider.',
          code: 'QUOTA_EXHAUSTED',
        },
        { status: 429 }
      );
    }

    if (message.includes('SAFETY') || message.includes('content_policy')) {
      return NextResponse.json(
        {
          error: 'Response blocked by safety filters. Try rephrasing your query.',
          code: 'SAFETY_BLOCKED',
        },
        { status: 422 }
      );
    }

    console.error('[OSIRIS AI] Analysis error:', message);
    return NextResponse.json(
      { error: 'Intelligence analysis failed. Please try again.', code: 'ANALYSIS_FAILED' },
      { status: 500 }
    );
  }
}

function getDefaultModel(provider: AIProvider): string {
  switch (provider) {
    case 'openrouter': return 'google/gemini-2.0-flash-001';
    case 'anthropic': return 'claude-sonnet-4-20250514';
    case 'openai': return 'gpt-4o';
    case 'gemini': return 'gemini-2.0-flash';
  }
}
