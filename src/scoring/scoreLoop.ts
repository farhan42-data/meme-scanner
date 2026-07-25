import { getScoringInputs, getBuyerSummaryForMint, upsertScore } from "../db/db.js";
import { computeScore } from "./scoreEngine.js";
import { tokenEvents } from "../discovery/ingest.js";

let timer: NodeJS.Timeout | null = null;

function runCycle(trackWindowMs: number, thresholds: { buyMin: number; watchMin: number }): void {
  const inputs = getScoringInputs(Date.now() - trackWindowMs);
  for (const input of inputs) {
    const buyers = getBuyerSummaryForMint(input.mint_address);
    const score = computeScore(input, buyers, thresholds);
    upsertScore(score);
    tokenEvents.emit("score-updated", score);
  }
}

export function startScoreLoop(
  intervalMs: number,
  trackWindowMs: number,
  thresholds: { buyMin: number; watchMin: number }
): void {
  // Run once synchronously before the interval starts. Without this, any
  // `verdict` left in the DB from a previous run (e.g. a different
  // threshold) is stale and readable by the paper trading loop's first tick
  // before this loop ever recomputes it.
  runCycle(trackWindowMs, thresholds);

  timer = setInterval(() => runCycle(trackWindowMs, thresholds), intervalMs);
  console.log(
    `[scoring] loop started (interval=${intervalMs}ms, BUY>=${thresholds.buyMin}, WATCH>=${thresholds.watchMin})`
  );
}

export function stopScoreLoop(): void {
  if (timer) clearInterval(timer);
}
