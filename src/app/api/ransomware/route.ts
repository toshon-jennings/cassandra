import { NextResponse } from 'next/server';
import { byIso2 } from '@/lib/countryCentroids';

export const dynamic = 'force-dynamic';

/**
 * CASSANDRA — Ransomware Feed (ransomware.live)
 * Source: ransomware.live's public bulk victims dump — free, keyless.
 * The documented rate-limited `/v2/*` API endpoints 404 in practice; the
 * static `data.ransomware.live/victims.json` dump (linked from their own
 * download page) is what actually works, so that's what we fetch here.
 * Attribution required per their terms: https://www.ransomware.live/disclaimer
 */

const VICTIMS_URL = 'https://data.ransomware.live/victims.json';
const RECENT_LIMIT = 150;

interface Victim {
  post_title?: string;
  group_name?: string;
  discovered?: string;
  published?: string;
  country?: string;
  activity?: string;
  description?: string;
}

export async function GET() {
  try {
    const res = await fetch(VICTIMS_URL, {
      signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'Cassandra/4.2 (personal, non-commercial)', Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!res.ok) throw new Error(`ransomware.live ${res.status}`);
    const victims: Victim[] = await res.json();

    const recent = [...victims]
      .sort((a, b) => new Date(b.discovered || b.published || 0).getTime() - new Date(a.discovered || a.published || 0).getTime())
      .slice(0, RECENT_LIMIT);

    let id = 0;
    const threats = recent
      .map((v) => {
        const coords = byIso2(v.country);
        if (!coords) return null;
        // Jitter within country so co-located victims don't stack exactly
        const jLng = ((id * 173.7) % 200 - 100) / 100 * 3;
        const jLat = ((id * 293.1) % 200 - 100) / 100 * 3;
        id++;
        return {
          id: `rw-${id}`,
          lat: coords[1] + jLat,
          lng: coords[0] + jLng,
          victim: v.post_title || 'Unknown organization',
          group: v.group_name || 'unknown',
          sector: v.activity || 'Unknown',
          country: v.country || 'Unknown',
          discovered: v.discovered || v.published || null,
        };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);

    return NextResponse.json(
      {
        threats,
        total: threats.length,
        timestamp: new Date().toISOString(),
        source: 'ransomware.live',
      },
      { headers: { 'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800' } },
    );
  } catch (error) {
    console.error('[CASSANDRA] Ransomware feed error:', error);
    return NextResponse.json({ threats: [], total: 0, error: 'Ransomware feed unavailable' }, { status: 500 });
  }
}
