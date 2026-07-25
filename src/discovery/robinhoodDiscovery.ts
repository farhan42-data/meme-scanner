import {
  insertToken,
  getManualWatchTokens,
  getRobinhoodTokens,
  insertMarketSnapshot,
  upsertRobinhoodCheck,
} from "../db/db.js";
import { fetchLatestBoosts, fetchTopBoosts, fetchBestPairForAddress } from "../market/dexscreener.js";
import { runRobinhoodCheck } from "../safety/robinhoodCheck.js";
import { EventEmitter } from "node:events";

const CHAIN = "robinhood";
export const robinhoodEvents = new EventEmitter();

async function discoverNewCandidates(): Promise<string[]> {
  const addresses = new Set<string>();

  try {
    const [latest, top] = await Promise.all([fetchLatestBoosts(), fetchTopBoosts()]);
    for (const b of [...latest, ...top]) {
      if (b.chainId === CHAIN) addresses.add(b.tokenAddress);
    }
  } catch (err) {
    console.error("[robinhood] failed to fetch boosted tokens:", err);
  }

  for (const w of getManualWatchTokens(CHAIN)) {
    addresses.add(w.address);
  }

  return [...addresses];
}

async function registerToken(address: string): Promise<void> {
  const pair = await fetchBestPairForAddress(address, CHAIN);
  if (!pair) return; // no pool found yet — skip, will retry on a later cycle

  const inserted = insertToken({
    mint_address: address,
    name: pair.baseToken.name ?? null,
    ticker: pair.baseToken.symbol ?? null,
    creator_wallet: null, // not derivable from DexScreener data alone for EVM tokens
    initial_market_cap: pair.marketCap ?? pair.fdv ?? null,
    launch_time: pair.pairCreatedAt ?? null,
    metadata_uri: null,
    image_url: null,
    raw_payload: JSON.stringify(pair),
    discovered_at: Date.now(),
    chain: CHAIN,
  });

  if (inserted) {
    console.log(`[robinhood] new token: ${pair.baseToken.name ?? "?"} (${pair.baseToken.symbol ?? "?"}) ${address}`);
    robinhoodEvents.emit("new-robinhood-token", { mint_address: address });
  }
}

async function refreshTracked(): Promise<void> {
  const tracked = getRobinhoodTokens(500);
  for (const token of tracked) {
    const address = token.mint_address as string;
    try {
      const pair = await fetchBestPairForAddress(address, CHAIN);
      if (!pair) continue;

      insertMarketSnapshot({
        mint_address: address,
        price_usd: pair.priceUsd ? Number(pair.priceUsd) : null,
        market_cap_usd: pair.marketCap ?? pair.fdv ?? null,
        liquidity_usd: pair.liquidity?.usd ?? null,
        volume_m5: pair.volume?.m5 ?? null,
        volume_h1: pair.volume?.h1 ?? null,
        volume_h24: pair.volume?.h24 ?? null,
        price_change_h24: pair.priceChange?.h24 ?? null,
        dex_id: pair.dexId ?? null,
        captured_at: Date.now(),
      });

      const check = await runRobinhoodCheck(pair, address);
      upsertRobinhoodCheck(check);
      robinhoodEvents.emit("robinhood-updated", check);
    } catch (err) {
      console.error(`[robinhood] failed to refresh ${address}:`, err);
    }
  }
}

export async function runRobinhoodCycle(): Promise<void> {
  const candidates = await discoverNewCandidates();
  for (const address of candidates) {
    await registerToken(address);
  }
  await refreshTracked();
}

let timer: NodeJS.Timeout | null = null;

export function startRobinhoodDiscovery(intervalMs: number): void {
  timer = setInterval(() => void runRobinhoodCycle(), intervalMs);
  console.log(`[robinhood] discovery loop started (interval=${intervalMs}ms)`);
}

export function stopRobinhoodDiscovery(): void {
  if (timer) clearInterval(timer);
}
