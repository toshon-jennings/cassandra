import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

type Quote = {
  price: number;
  change_percent: number;
  up: boolean;
  market_cap?: number;
};

const COINS: Record<string, string> = {
  bitcoin: 'Bitcoin',
  ethereum: 'Ethereum',
  solana: 'Solana',
  tether: 'Tether',
};

export async function GET() {
  try {
    const ids = Object.keys(COINS).join(',');
    const res = await fetch(
      `https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true&include_market_cap=true`,
      {
        signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json', 'User-Agent': 'CASSANDRA-Intelligence-Platform' },
        cache: 'no-store',
      },
    );

    if (!res.ok) {
      return NextResponse.json({ crypto: {}, error: `CoinGecko ${res.status}` });
    }

    const data = await res.json();
    const crypto: Record<string, Quote> = {};
    for (const [id, label] of Object.entries(COINS)) {
      const row = data?.[id];
      if (!row?.usd) continue;
      const change = Number(row.usd_24h_change || 0);
      crypto[label] = {
        price: Math.round(Number(row.usd) * 100) / 100,
        change_percent: Math.round(change * 100) / 100,
        up: change >= 0,
        market_cap: row.usd_market_cap ? Math.round(Number(row.usd_market_cap)) : undefined,
      };
    }

    return NextResponse.json({
      crypto,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return NextResponse.json({ crypto: {}, error: error instanceof Error ? error.message : 'Failed' }, { status: 500 });
  }
}
