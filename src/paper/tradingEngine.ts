import {
  getBuyVerdictCandidates,
  hasOpenPositionForMint,
  countOpenPositions,
  openPaperPosition,
  getOpenPositions,
  updatePositionPeak,
  closePaperPosition,
  hasSmartWalletSellSince,
  getLatestPrice,
  getVerdictForMint,
  type OpenPaperPosition,
} from "../db/db.js";

export interface PaperConfig {
  positionSizeSol: number;
  maxOpenPositions: number;
  trailingStopPct: number;
  hardStopLossPct: number;
  maxHoldMinutes: number;
}

export function scanForEntries(config: PaperConfig, trackWindowMs: number): { mint_address: string }[] {
  const opened: { mint_address: string }[] = [];
  if (countOpenPositions() >= config.maxOpenPositions) return opened;

  const candidates = getBuyVerdictCandidates(Date.now() - trackWindowMs);
  for (const candidate of candidates) {
    if (countOpenPositions() >= config.maxOpenPositions) break;
    if (hasOpenPositionForMint(candidate.mint_address)) continue;

    const latest = getLatestPrice(candidate.mint_address);
    if (!latest?.price_usd) continue;

    openPaperPosition({
      mint_address: candidate.mint_address,
      entry_price_usd: latest.price_usd,
      entry_mc_usd: latest.market_cap_usd,
      entry_score: candidate.overall_score,
      entry_time: Date.now(),
      size_sol: config.positionSizeSol,
    });
    opened.push({ mint_address: candidate.mint_address });
  }
  return opened;
}

interface ExitDecision {
  position: OpenPaperPosition;
  exitPriceUsd: number;
  exitMcUsd: number | null;
  reason: string;
  pnlPct: number;
}

function evaluateExit(position: OpenPaperPosition, config: PaperConfig): ExitDecision | null {
  const latest = getLatestPrice(position.mint_address);
  if (!latest?.price_usd) return null;

  const currentPrice = latest.price_usd;
  const pnlPct = ((currentPrice - position.entry_price_usd) / position.entry_price_usd) * 100;

  if (currentPrice > position.peak_price_usd) {
    updatePositionPeak(position.id, currentPrice);
  }
  const peak = Math.max(currentPrice, position.peak_price_usd);

  // Priority order: smart-wallet exit signal first (most information-dense),
  // then risk controls, then score reversal, then time-based backstop.
  if (hasSmartWalletSellSince(position.mint_address, position.entry_time)) {
    return { position, exitPriceUsd: currentPrice, exitMcUsd: latest.market_cap_usd, reason: "Smart wallet sold", pnlPct };
  }

  const dropFromPeakPct = ((peak - currentPrice) / peak) * 100;
  if (dropFromPeakPct >= config.trailingStopPct) {
    return {
      position,
      exitPriceUsd: currentPrice,
      exitMcUsd: latest.market_cap_usd,
      reason: `Trailing stop (down ${dropFromPeakPct.toFixed(1)}% from peak)`,
      pnlPct,
    };
  }

  if (pnlPct <= -config.hardStopLossPct) {
    return {
      position,
      exitPriceUsd: currentPrice,
      exitMcUsd: latest.market_cap_usd,
      reason: `Hard stop-loss (${pnlPct.toFixed(1)}% from entry)`,
      pnlPct,
    };
  }

  const verdict = getVerdictForMint(position.mint_address);
  if (verdict === "REJECT") {
    return { position, exitPriceUsd: currentPrice, exitMcUsd: latest.market_cap_usd, reason: "Score dropped to REJECT", pnlPct };
  }

  const heldMinutes = (Date.now() - position.entry_time) / 60_000;
  if (heldMinutes >= config.maxHoldMinutes) {
    return {
      position,
      exitPriceUsd: currentPrice,
      exitMcUsd: latest.market_cap_usd,
      reason: `Max hold time reached (${config.maxHoldMinutes}min)`,
      pnlPct,
    };
  }

  return null;
}

export function scanForExits(config: PaperConfig): ExitDecision[] {
  const closed: ExitDecision[] = [];
  for (const position of getOpenPositions()) {
    const decision = evaluateExit(position, config);
    if (!decision) continue;
    closePaperPosition({
      id: position.id,
      exit_price_usd: decision.exitPriceUsd,
      exit_mc_usd: decision.exitMcUsd,
      exit_time: Date.now(),
      exit_reason: decision.reason,
      pnl_pct: decision.pnlPct,
    });
    closed.push(decision);
  }
  return closed;
}
