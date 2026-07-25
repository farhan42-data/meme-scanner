import { searchDexScreener, type DexScreenerPair } from "../market/dexscreener.js";
import type { RobinhoodCheckRecord } from "../db/db.js";

// DexScreener-only heuristics. Unlike the Solana pipeline (which uses Helius
// to check mint/freeze authority directly on-chain), there's no EVM RPC
// configured here, so contract ownership/mint-function checks aren't
// possible — this is a deliberately weaker check than Solana's rug-check,
// and every result says so explicitly.
export async function runRobinhoodCheck(pair: DexScreenerPair, mintAddress: string): Promise<RobinhoodCheckRecord> {
  const reasons: string[] = [];
  let riskScore = 0;

  let collisionCount: number | null = null;
  try {
    const nameOrSymbol = pair.baseToken.symbol || pair.baseToken.name;
    if (nameOrSymbol) {
      const matches = await searchDexScreener(nameOrSymbol);
      const distinctAddresses = new Set(
        matches.filter((p) => p.chainId === "robinhood").map((p) => p.baseToken.address.toLowerCase())
      );
      distinctAddresses.delete(mintAddress.toLowerCase());
      collisionCount = distinctAddresses.size;
      if (collisionCount > 0) {
        riskScore += 40;
        reasons.push(
          `${collisionCount} other token(s) share this name/symbol on Robinhood Chain — verify you have the official contract before trusting this one`
        );
      }
    }
  } catch (err) {
    reasons.push(`Collision check failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const liquidityUsd = pair.liquidity?.usd ?? null;
  if (liquidityUsd === null) {
    riskScore += 20;
    reasons.push("Liquidity: unknown");
  } else if (liquidityUsd < 1_000) {
    riskScore += 35;
    reasons.push(`Liquidity: $${Math.round(liquidityUsd).toLocaleString()} (very thin)`);
  } else if (liquidityUsd < 5_000) {
    riskScore += 20;
    reasons.push(`Liquidity: $${Math.round(liquidityUsd).toLocaleString()} (thin)`);
  } else if (liquidityUsd < 20_000) {
    riskScore += 5;
    reasons.push(`Liquidity: $${Math.round(liquidityUsd).toLocaleString()}`);
  }

  const ageMinutes = pair.pairCreatedAt ? (Date.now() - pair.pairCreatedAt) / 60_000 : null;
  if (ageMinutes !== null && ageMinutes < 10) {
    riskScore += 15;
    reasons.push(`Pair created ${ageMinutes.toFixed(0)} min ago — still very early, high uncertainty`);
  }

  const volume24h = pair.volume?.h24 ?? null;
  const volumeLiquidityRatio = liquidityUsd && liquidityUsd > 0 && volume24h !== null ? volume24h / liquidityUsd : null;
  if (volumeLiquidityRatio !== null && volumeLiquidityRatio > 20) {
    riskScore += 20;
    reasons.push(
      `24h volume is ${volumeLiquidityRatio.toFixed(1)}x liquidity — extreme churn relative to pool depth, higher manipulation/rug risk`
    );
  }

  riskScore = Math.min(riskScore, 100);
  const riskLevel = riskScore <= 20 ? "LOW" : riskScore <= 50 ? "MEDIUM" : "HIGH";

  reasons.push("Note: no on-chain contract ownership/mint-authority check available for this chain (no EVM RPC configured)");

  return {
    mint_address: mintAddress,
    name_collision_count: collisionCount,
    liquidity_usd: liquidityUsd,
    pair_age_minutes: ageMinutes,
    volume_liquidity_ratio: volumeLiquidityRatio,
    risk_score: riskScore,
    risk_level: riskLevel,
    reasons: JSON.stringify(reasons),
    checked_at: Date.now(),
  };
}
