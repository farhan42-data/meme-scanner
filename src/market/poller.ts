import { getTrackedMints, insertMarketSnapshot } from "../db/db.js";
import { fetchMarketSnapshots } from "./dexscreener.js";
import { tokenEvents } from "../discovery/ingest.js";

const BATCH_SIZE = 30;

let cursor = 0;
let timer: NodeJS.Timeout | null = null;

async function pollNextBatch(trackWindowMs: number): Promise<void> {
  const mints = getTrackedMints(Date.now() - trackWindowMs);
  if (mints.length === 0) return;

  if (cursor >= mints.length) cursor = 0;
  const batch = mints.slice(cursor, cursor + BATCH_SIZE);
  cursor += BATCH_SIZE;

  try {
    const snapshots = await fetchMarketSnapshots(batch);
    for (const snapshot of snapshots) {
      insertMarketSnapshot(snapshot);
      tokenEvents.emit("market-updated", snapshot);
    }
  } catch (err) {
    console.error("[market] poll batch failed:", err);
  }
}

export function startMarketPoller(intervalMs: number, trackWindowMs: number): void {
  timer = setInterval(() => {
    void pollNextBatch(trackWindowMs);
  }, intervalMs);
  console.log(
    `[market] poller started (interval=${intervalMs}ms, track window=${Math.round(trackWindowMs / 60000)}min)`
  );
}

export function stopMarketPoller(): void {
  if (timer) clearInterval(timer);
}
