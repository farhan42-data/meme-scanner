import type { ScoringInput, ScoreRecord, BuyerSummary } from "../db/db.js";

// Weights sum to 1. Narrative/social signals from the original wishlist are
// deliberately excluded — deferred until there's a real data source for
// them, rather than faking a number. Only signals backed by real data here.
const WEIGHTS = {
  safety: 0.35,
  wallet: 0.3,
  momentum: 0.25,
  liquidity: 0.1,
};

function safetySubscore(riskScore: number | null): { score: number; reason: string } {
  if (riskScore === null) return { score: 50, reason: "Safety: not yet checked (neutral default)" };
  const score = Math.max(0, 100 - riskScore);
  return { score, reason: `Safety: risk score ${riskScore}/100` };
}

function walletSubscore(buyers: BuyerSummary): { score: number; reason: string } {
  if (buyers.smart_buyer_count >= 3) return { score: 100, reason: `Wallets: ${buyers.smart_buyer_count} smart-tagged buyers (strong consensus)` };
  if (buyers.smart_buyer_count === 2) return { score: 80, reason: "Wallets: 2 smart-tagged buyers" };
  if (buyers.smart_buyer_count === 1) return { score: 60, reason: "Wallets: 1 smart-tagged buyer" };
  if (buyers.buyer_count >= 10) return { score: 40, reason: `Wallets: ${buyers.buyer_count} buyers, none smart-tagged yet` };
  if (buyers.buyer_count >= 3) return { score: 25, reason: `Wallets: ${buyers.buyer_count} buyers` };
  if (buyers.buyer_count >= 1) return { score: 10, reason: `Wallets: ${buyers.buyer_count} buyer` };
  return { score: 0, reason: "Wallets: no buyers observed yet" };
}

function momentumSubscore(earliestMc: number | null, latestMc: number | null): { score: number; reason: string } {
  if (!earliestMc || !latestMc || earliestMc <= 0) {
    return { score: 40, reason: "Momentum: not enough snapshot history yet (neutral default)" };
  }
  const ratio = latestMc / earliestMc;
  if (ratio >= 3) return { score: 100, reason: `Momentum: market cap up ${((ratio - 1) * 100).toFixed(0)}% since discovery` };
  if (ratio >= 2) return { score: 85, reason: `Momentum: market cap up ${((ratio - 1) * 100).toFixed(0)}% since discovery` };
  if (ratio >= 1.5) return { score: 70, reason: `Momentum: market cap up ${((ratio - 1) * 100).toFixed(0)}% since discovery` };
  if (ratio >= 1.1) return { score: 55, reason: `Momentum: market cap up ${((ratio - 1) * 100).toFixed(0)}% since discovery` };
  if (ratio >= 0.9) return { score: 40, reason: "Momentum: market cap roughly flat since discovery" };
  if (ratio >= 0.5) return { score: 20, reason: `Momentum: market cap down ${((1 - ratio) * 100).toFixed(0)}% since discovery` };
  return { score: 0, reason: `Momentum: market cap down ${((1 - ratio) * 100).toFixed(0)}% since discovery` };
}

function liquiditySubscore(liquidityUsd: number | null): { score: number; reason: string } {
  if (liquidityUsd === null) return { score: 30, reason: "Liquidity: unknown (neutral-low default)" };
  if (liquidityUsd >= 50_000) return { score: 100, reason: `Liquidity: $${Math.round(liquidityUsd).toLocaleString()}` };
  if (liquidityUsd >= 20_000) return { score: 80, reason: `Liquidity: $${Math.round(liquidityUsd).toLocaleString()}` };
  if (liquidityUsd >= 5_000) return { score: 50, reason: `Liquidity: $${Math.round(liquidityUsd).toLocaleString()}` };
  if (liquidityUsd >= 1_000) return { score: 25, reason: `Liquidity: $${Math.round(liquidityUsd).toLocaleString()}` };
  return { score: 0, reason: `Liquidity: $${Math.round(liquidityUsd).toLocaleString()} (very thin)` };
}

export function computeScore(
  input: ScoringInput,
  buyers: BuyerSummary,
  thresholds: { buyMin: number; watchMin: number }
): ScoreRecord {
  const safety = safetySubscore(input.risk_score);
  const wallet = walletSubscore(buyers);
  const momentum = momentumSubscore(input.earliest_mc, input.latest_mc);
  const liquidity = liquiditySubscore(input.liquidity_usd);

  const overall =
    safety.score * WEIGHTS.safety +
    wallet.score * WEIGHTS.wallet +
    momentum.score * WEIGHTS.momentum +
    liquidity.score * WEIGHTS.liquidity;

  const verdict = overall >= thresholds.buyMin ? "BUY" : overall >= thresholds.watchMin ? "WATCH" : "REJECT";

  return {
    mint_address: input.mint_address,
    overall_score: Math.round(overall * 10) / 10,
    verdict,
    safety_subscore: safety.score,
    wallet_subscore: wallet.score,
    momentum_subscore: momentum.score,
    liquidity_subscore: liquidity.score,
    reasons: JSON.stringify([safety.reason, wallet.reason, momentum.reason, liquidity.reason]),
    computed_at: Date.now(),
  };
}
