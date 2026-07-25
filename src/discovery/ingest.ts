import { EventEmitter } from "node:events";
import { insertToken, type TokenRecord } from "../db/db.js";
import { startPumpPortalClient, type RawTokenMessage } from "./pumpPortalClient.js";

export const tokenEvents = new EventEmitter();

// PumpPortal's subscribeNewToken payload includes both a "create" event for
// brand-new tokens and (per its docs) other txType values (e.g. trades) on
// the same stream. Only "create" events are genuinely new-token launches —
// anything else (observed live: trade messages against unrelated mints like
// USDC) must be filtered out or it pollutes the discovery feed.
function isNewTokenMessage(msg: RawTokenMessage): boolean {
  return msg.txType === "create" && typeof msg.mint === "string";
}

function normalize(msg: RawTokenMessage): TokenRecord | null {
  const mintAddress = (msg.mint ?? msg.mintAddress) as string | undefined;
  if (!mintAddress) return null;

  return {
    mint_address: mintAddress,
    name: (msg.name as string) ?? null,
    ticker: (msg.symbol as string) ?? null,
    creator_wallet: (msg.traderPublicKey as string) ?? null,
    initial_market_cap: (msg.marketCapSol as number) ?? null,
    launch_time: Date.now(),
    metadata_uri: (msg.uri as string) ?? null,
    image_url: null,
    raw_payload: JSON.stringify(msg),
    discovered_at: Date.now(),
  };
}

export function startDiscovery(wsUrl: string): void {
  let loggedSample = false;

  startPumpPortalClient({
    url: wsUrl,
    onMessage: (msg) => {
      if (!loggedSample) {
        console.log("[ingest] sample raw message:", JSON.stringify(msg).slice(0, 500));
        loggedSample = true;
      }

      if (!isNewTokenMessage(msg)) return;

      const record = normalize(msg);
      if (!record) return;

      const inserted = insertToken(record);
      if (inserted) {
        console.log(`[ingest] new token: ${record.name ?? "?"} (${record.ticker ?? "?"}) ${record.mint_address}`);
        tokenEvents.emit("new-token", record);
      }
    },
  });
}
