/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import { byIso2 } from '@/lib/countryCentroids';

export const dynamic = 'force-dynamic';

/**
 * Global internet outage detection — IODA (Internet Outage Detection and
 * Analysis), CAIDA / Georgia Tech Research Corporation. Free, keyless.
 *
 * Data is licensed for academic research and education purposes; other use
 * requires permission (see LICENSE terms at ioda-api). Used here as a
 * personal, non-commercial signal feeding the Oracle's world-state brief —
 * not redistributed or monetized. Attribution: "Data (c) Georgia Tech
 * Research Corporation, via IODA (ioda.live)."
 */

const IODA_BASE = 'https://api.ioda.inetintel.cc.gatech.edu/v2';

export async function GET() {
  try {
    const until = Math.floor(Date.now() / 1000);
    const from = until - 86400; // last 24h window
    const url = `${IODA_BASE}/outages/summary?from=${from}&until=${until}&entityType=country&orderBy=score/desc&limit=20`;
    const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`IODA ${res.status}`);
    const json = await res.json();
    const rows: any[] = json?.data || [];

    const features = rows
      .map((row) => {
        const coords = byIso2(row.entity?.code);
        if (!coords) return null;
        const score = Math.round(row.scores?.overall ?? 0);
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: coords },
          properties: {
            country: row.entity?.name || row.entity?.code,
            score,
            event_count: row.event_cnt ?? 0,
            label: `${row.entity?.name}: outage score ${score.toLocaleString()}`,
          },
        };
      })
      .filter(Boolean);

    const summary = features
      .slice(0, 8)
      .map((f: any) => `${f.properties.country} (score ${f.properties.score.toLocaleString()})`)
      .join(', ');

    return NextResponse.json(
      {
        type: 'FeatureCollection',
        features,
        summary: summary ? `Internet outage signals — ${summary}` : '',
        count: features.length,
        attribution: 'Data (c) Georgia Tech Research Corporation, via IODA (ioda.live)',
      },
      { headers: { 'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600' } },
    );
  } catch {
    return NextResponse.json({ type: 'FeatureCollection', features: [], summary: '', count: 0, error: 'IODA unavailable' });
  }
}
