import { scanForEntries, scanForExits, type PaperConfig } from "./tradingEngine.js";
import { tokenEvents } from "../discovery/ingest.js";

let timer: NodeJS.Timeout | null = null;

function runCycle(config: PaperConfig, trackWindowMs: number): void {
  const opened = scanForEntries(config, trackWindowMs);
  for (const o of opened) {
    console.log(`[paper] opened position: ${o.mint_address}`);
    tokenEvents.emit("position-opened", o);
  }

  const closed = scanForExits(config);
  for (const c of closed) {
    console.log(`[paper] closed position: ${c.position.mint_address} — ${c.reason} (${c.pnlPct.toFixed(1)}%)`);
    tokenEvents.emit("position-closed", {
      mint_address: c.position.mint_address,
      reason: c.reason,
      pnl_pct: c.pnlPct,
    });
  }
}

export function startPaperTradingLoop(intervalMs: number, trackWindowMs: number, config: PaperConfig): void {
  timer = setInterval(() => runCycle(config, trackWindowMs), intervalMs);
  console.log(
    `[paper] trading loop started (interval=${intervalMs}ms, size=${config.positionSizeSol} SOL, max positions=${config.maxOpenPositions}, trailing stop=${config.trailingStopPct}%, hard stop=${config.hardStopLossPct}%, max hold=${config.maxHoldMinutes}min)`
  );
}

export function stopPaperTradingLoop(): void {
  if (timer) clearInterval(timer);
}
