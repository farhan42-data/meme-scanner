import { getTrackedMintsWithBondingCurve, insertWalletTrade } from "../db/db.js";
import { getParsedTransactions, isHeliusConfigured } from "../safety/heliusClient.js";
import { parseTrade } from "./tradeParser.js";
import { tokenEvents } from "../discovery/ingest.js";

let cursor = 0;
let timer: NodeJS.Timeout | null = null;

// signature we've already seen for each mint, so incremental polls only
// fetch newer activity. In-memory only — lost on restart, but signature is
// a PRIMARY KEY in wallet_trades so re-fetched overlap is just a no-op.
const lastSeenSignature = new Map<string, string>();

async function pollNext(trackWindowMs: number): Promise<void> {
  const tracked = getTrackedMintsWithBondingCurve(Date.now() - trackWindowMs).filter(
    (t) => t.bonding_curve_key
  );
  if (tracked.length === 0) return;

  if (cursor >= tracked.length) cursor = 0;
  const target = tracked[cursor];
  cursor += 1;

  try {
    const txs = await getParsedTransactions(target.bonding_curve_key!, {
      until: lastSeenSignature.get(target.mint_address),
      limit: 30,
    });
    if (txs.length === 0) return;

    lastSeenSignature.set(target.mint_address, txs[0].signature);

    for (const tx of txs) {
      const trade = parseTrade(tx, target.mint_address);
      if (!trade) continue;
      const inserted = insertWalletTrade(trade);
      if (inserted) {
        tokenEvents.emit("wallet-trade", trade);
      }
    }
  } catch (err) {
    console.error(`[wallets] failed to poll trades for ${target.mint_address}:`, err);
  }
}

export function startTradePoller(intervalMs: number, trackWindowMs: number): void {
  if (!isHeliusConfigured()) {
    console.warn("[wallets] HELIUS_API_KEY not set — wallet trade tracking disabled");
    return;
  }

  timer = setInterval(() => {
    void pollNext(trackWindowMs);
  }, intervalMs);

  console.log(`[wallets] trade poller started (interval=${intervalMs}ms)`);
}

export function stopTradePoller(): void {
  if (timer) clearInterval(timer);
}
