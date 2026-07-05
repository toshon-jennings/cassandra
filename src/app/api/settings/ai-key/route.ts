/**
 * ═══════════════════════════════════════════════════════════════
 *  OSIRIS — AI Key Settings Endpoint
 *  GET    /api/settings/ai-key   → saved-key status per provider
 *  POST   /api/settings/ai-key   → save key (+optional model) to .env.local
 *  DELETE /api/settings/ai-key   → remove key for a provider
 *
 *  Local-only: writes secrets to disk, so it refuses non-loopback
 *  requests. The full key is never echoed back to the browser.
 * ═══════════════════════════════════════════════════════════════
 */

import { NextRequest, NextResponse } from 'next/server';
import { saveAiKey, clearAiKey, getAiKeyStatus, PROVIDER_KEY_VARS } from '@/lib/env-key-store';

export const dynamic = 'force-dynamic';

function isLocalRequest(request: NextRequest): boolean {
  const host = request.headers.get('host')?.split(':')[0] || '';
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export async function GET(request: NextRequest) {
  if (!isLocalRequest(request)) {
    return NextResponse.json({ error: 'Local access only.' }, { status: 403 });
  }
  return NextResponse.json({ providers: getAiKeyStatus() });
}

export async function POST(request: NextRequest) {
  if (!isLocalRequest(request)) {
    return NextResponse.json({ error: 'Local access only.' }, { status: 403 });
  }

  let body: { provider?: string; apiKey?: string; model?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const provider = body.provider?.trim().toLowerCase() || '';
  const apiKey = body.apiKey?.trim() || '';
  if (!PROVIDER_KEY_VARS[provider]) {
    return NextResponse.json({ error: 'Unknown provider.' }, { status: 400 });
  }
  if (!apiKey || apiKey.length < 8 || /[\r\n]/.test(apiKey)) {
    return NextResponse.json({ error: 'Invalid API key.' }, { status: 400 });
  }

  try {
    saveAiKey(provider, apiKey, body.model);
    return NextResponse.json({ ok: true, providers: getAiKeyStatus() });
  } catch (err) {
    console.error('[OSIRIS] Failed to save AI key:', err);
    return NextResponse.json({ error: 'Could not write .env.local.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  if (!isLocalRequest(request)) {
    return NextResponse.json({ error: 'Local access only.' }, { status: 403 });
  }

  const provider = request.nextUrl.searchParams.get('provider')?.trim().toLowerCase() || '';
  if (!PROVIDER_KEY_VARS[provider]) {
    return NextResponse.json({ error: 'Unknown provider.' }, { status: 400 });
  }

  try {
    clearAiKey(provider);
    return NextResponse.json({ ok: true, providers: getAiKeyStatus() });
  } catch (err) {
    console.error('[OSIRIS] Failed to clear AI key:', err);
    return NextResponse.json({ error: 'Could not write .env.local.' }, { status: 500 });
  }
}
