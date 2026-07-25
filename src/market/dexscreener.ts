import type { MarketSnapshotRecord } from "../db/db.js";

const BASE_URL = "https://api.dexscreener.com/latest/dex/tokens";
const MAX_MINTS_PER_CALL = 30;

interface DexScreenerPair {
  chainId: string;
  dexId: string;
  baseToken: { address: string };
  priceUsd?: string;
  marketCap?: number;
  fdv?: number;
  liquidity?: { usd?: number };
  volume?: { m5?: number; h1?: number; h24?: number };
  priceChange?: { h24?: number };
  pairCreatedAt?: number;
}

interface DexScreenerResponse {
  pairs: DexScreenerPair[] | null;
}

function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

// For a mint with multiple pairs (rare for fresh pump.fun tokens, but
// possible), prefer the pair with the highest liquidity as the
// representative snapshot.
function pickBestPair(pairs: DexScreenerPair[]): DexScreenerPair {
  return pairs.reduce((best, p) =>
    (p.liquidity?.usd ?? 0) > (best.liquidity?.usd ?? 0) ? p : best
  );
}

export async function fetchMarketSnapshots(mints: string[]): Promise<MarketSnapshotRecord[]> {
  const results: MarketSnapshotRecord[] = [];
  const now = Date.now();

  for (const batch of chunk(mints, MAX_MINTS_PER_CALL)) {
    const url = `${BASE_URL}/${batch.join(",")}`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`DexScreener HTTP ${res.status}: ${await res.text()}`);
    }
    const json = (await res.json()) as DexScreenerResponse;
    const pairsByMint = new Map<string, DexScreenerPair[]>();
    for (const pair of json.pairs ?? []) {
      const list = pairsByMint.get(pair.baseToken.address) ?? [];
      list.push(pair);
      pairsByMint.set(pair.baseToken.address, list);
    }

    for (const mint of batch) {
      const pairs = pairsByMint.get(mint);
      if (!pairs || pairs.length === 0) continue; // no pair yet — skip, retried next cycle
      const pair = pickBestPair(pairs);
      results.push({
        mint_address: mint,
        price_usd: pair.priceUsd ? Number(pair.priceUsd) : null,
        market_cap_usd: pair.marketCap ?? pair.fdv ?? null,
        liquidity_usd: pair.liquidity?.usd ?? null,
        volume_m5: pair.volume?.m5 ?? null,
        volume_h1: pair.volume?.h1 ?? null,
        volume_h24: pair.volume?.h24 ?? null,
        price_change_h24: pair.priceChange?.h24 ?? null,
        dex_id: pair.dexId ?? null,
        captured_at: now,
      });
    }
  }

  return results;
}
