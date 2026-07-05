import { NextRequest, NextResponse } from 'next/server';
import { buildAgentSnapshot } from '@/lib/world-state';
import { getOracleState } from '@/lib/oracle-store';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const limit = Math.min(Number(request.nextUrl.searchParams.get('limit')) || 260, 500);
  const snapshot = await buildAgentSnapshot(request.nextUrl.origin, limit);
  const state = getOracleState();
  return NextResponse.json({
    ...snapshot,
    model: state.model,
    predictions: state.lastRun?.predictions || [],
    live_stream: '/api/oracle/state/stream',
  });
}
