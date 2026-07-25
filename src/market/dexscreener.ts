import type { MarketSnapshotRecord } from "../db/db.js";

const BASE_URL = "https://api.dexscreener.com/latest/dex/tokens";
const MAX_MINTS_PER_CALL = 30;

export interface DexScreenerPair {
  chainId: string;
  dexId: string;
  baseToken: { address: string; name?: string; symbol?: string };
  priceUsd?: string;
  marketCap?: number;
  fdv?: number;
  liquidity?: { usd?: number };
  volume?: { m5?: number; h1?: number; h24?: number };
  txns?: { h24?: { buys?: number; sells?: number } };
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

// For a mint/address with multiple pairs, prefer the pair with the highest
// liquidity as the representative snapshot. When chainId is given, only
// pairs on that chain are considered — matters for EVM addresses, which
// (unlike Solana mints) could in principle collide across chains.
function pickBestPair(pairs: DexScreenerPair[], chainId?: string): DexScreenerPair | null {
  const candidates = chainId ? pairs.filter((p) => p.chainId === chainId) : pairs;
  if (candidates.length === 0) return null;
  return candidates.reduce((best, p) => ((p.liquidity?.usd ?? 0) > (best.liquidity?.usd ?? 0) ? p : best));
}

export async function fetchMarketSnapshots(mints: string[], chainId?: string): Promise<MarketSnapshotRecord[]> {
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
      if (!pairs) continue;
      const pair = pickBestPair(pairs, chainId);
      if (!pair) continue;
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

// Full pair details for a single address (name/symbol/age/txns), used for
// first-time token registration and legitimacy checks — richer than the
// narrow MarketSnapshotRecord shape fetchMarketSnapshots returns.
export async function fetchBestPairForAddress(address: string, chainId?: string): Promise<DexScreenerPair | null> {
  const res = await fetch(`${BASE_URL}/${address}`);
  if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as DexScreenerResponse;
  return pickBestPair(json.pairs ?? [], chainId);
}

export async function searchDexScreener(query: string): Promise<DexScreenerPair[]> {
  const res = await fetch(`https://api.dexscreener.com/latest/dex/search?q=${encodeURIComponent(query)}`);
  if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}: ${await res.text()}`);
  const json = (await res.json()) as DexScreenerResponse;
  return json.pairs ?? [];
}

export interface TokenBoost {
  chainId: string;
  tokenAddress: string;
  description?: string;
}

async function fetchBoosts(path: string): Promise<TokenBoost[]> {
  const res = await fetch(`https://api.dexscreener.com/${path}`);
  if (!res.ok) throw new Error(`DexScreener HTTP ${res.status}: ${await res.text()}`);
  return (await res.json()) as TokenBoost[];
}

export const fetchLatestBoosts = () => fetchBoosts("token-boosts/latest/v1");
export const fetchTopBoosts = () => fetchBoosts("token-boosts/top/v1");
