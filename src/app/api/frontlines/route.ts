/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextResponse } from 'next/server';

/**
 * OSIRIS — Ukraine Frontline API
 * Fetches live warfront GeoJSON from DeepState Map
 */

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const url = 'https://deepstatemap.live/api/history/last';
    const res = await fetch(url, {
      signal: AbortSignal.timeout(12000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; OsirisBot/1.0)' },
    });

    if (!res.ok) {
      return NextResponse.json({
        type: 'FeatureCollection',
        features: [],
        frontlines: null,
        error: 'DeepState unavailable',
      });
    }

    const data = await res.json();
    const rawFeatures: any[] = data?.map?.features || [];
    const features = rawFeatures
      .filter((feature) => feature?.geometry?.type === 'Polygon')
      .map((feature) => {
        const rawName = String(feature?.properties?.name || '');
        const statusCode = rawName.match(/geoJSON\.status\.(\w+)/)?.[1] || 'none';
        if (statusCode === 'dismissed' || statusCode === 'dismissed_at') return null;
        const status = statusCode === 'occupied' ? 'occupied' : statusCode === 'unknown' ? 'contested' : 'other';
        const label =
          (rawName.split('///')[0] || '').trim() ||
          (status === 'occupied' ? 'Occupied territory' : status === 'contested' ? 'Contested zone' : 'Frontline area');
        return {
          type: 'Feature',
          geometry: feature.geometry,
          properties: { status, label },
        };
      })
      .filter(Boolean);

    return NextResponse.json({
      type: 'FeatureCollection',
      features,
      updated: data?.datetime || null,
      count: features.length,
      frontlines: data,
      timestamp: new Date().toISOString(),
    }, {
      headers: {
        'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=3600',
      },
    });
  } catch (error) {
    console.error('Frontlines fetch error:', error);
    return NextResponse.json({ frontlines: null, error: 'Failed to fetch frontline data' }, { status: 500 });
  }
}
