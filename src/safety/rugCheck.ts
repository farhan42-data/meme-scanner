import { getMintInfo, getTopHolders } from "./heliusClient.js";
import { countPriorLaunchesByCreator, type SafetyCheckRecord } from "../db/db.js";

// Thrown when the mint account isn't visible yet on the RPC node that
// answered — multi-node providers don't guarantee read-your-own-writes
// immediately after a transaction confirms, and this has been observed to
// take longer than a couple of seconds. Callers (the queue) should retry
// later rather than treat this as a final result.
export class MintNotFoundError extends Error {}

export async function runRugCheck(
  mintAddress: string,
  creatorWallet: string | null
): Promise<SafetyCheckRecord> {
  const reasons: string[] = [];
  let riskScore = 0;

  let mintAuthorityRevoked: 0 | 1 | null = null;
  let freezeAuthorityRevoked: 0 | 1 | null = null;
  let top10HolderPct: number | null = null;
  let errorMsg: string | null = null;

  try {
    const mintInfo = await getMintInfo(mintAddress);
    if (!mintInfo) {
      throw new MintNotFoundError(`Mint account not yet visible: ${mintAddress}`);
    }

    mintAuthorityRevoked = mintInfo.mintAuthority === null ? 1 : 0;
    freezeAuthorityRevoked = mintInfo.freezeAuthority === null ? 1 : 0;

    // Note: pump.fun bonding-curve tokens commonly keep mint authority
    // assigned to the bonding-curve program (not the creator wallet) until
    // the token migrates to Raydium. That shows up here as "not revoked"
    // even though it isn't the creator holding a rug lever. Treated as a
    // soft signal for now — worth recalibrating once we have outcome data
    // to check whether it actually correlates with rugs.
    if (!mintAuthorityRevoked) {
      riskScore += 25;
      reasons.push("Mint authority is still active (may be the pump.fun bonding curve program pre-migration, or the creator)");
    }
    if (!freezeAuthorityRevoked) {
      riskScore += 30;
      reasons.push("Freeze authority is still active — holder wallets could potentially be frozen");
    }

    const supplyRaw = BigInt(mintInfo.supply);
    const holders = await getTopHolders(mintAddress);
    if (supplyRaw > 0n && holders.length > 0) {
      const top10Raw = holders
        .slice(0, 10)
        .reduce((sum, h) => sum + BigInt(h.amount), 0n);
      top10HolderPct = Number((top10Raw * 10000n) / supplyRaw) / 100;

      if (top10HolderPct > 70) {
        riskScore += 35;
        reasons.push(`Top 10 holders control ${top10HolderPct.toFixed(1)}% of supply (very concentrated)`);
      } else if (top10HolderPct > 40) {
        riskScore += 25;
        reasons.push(`Top 10 holders control ${top10HolderPct.toFixed(1)}% of supply (concentrated)`);
      } else if (top10HolderPct > 20) {
        riskScore += 10;
        reasons.push(`Top 10 holders control ${top10HolderPct.toFixed(1)}% of supply`);
      }
    }
  } catch (err) {
    if (err instanceof MintNotFoundError) throw err;
    errorMsg = err instanceof Error ? err.message : String(err);
    riskScore += 20;
    reasons.push(`Safety check error: ${errorMsg}`);
  }

  let creatorPriorLaunches: number | null = null;
  if (creatorWallet) {
    creatorPriorLaunches = countPriorLaunchesByCreator(creatorWallet, mintAddress);
    if (creatorPriorLaunches > 10) {
      riskScore += 15;
      reasons.push(`Creator wallet has launched ${creatorPriorLaunches} other tokens (mass-deployer pattern)`);
    } else if (creatorPriorLaunches > 3) {
      riskScore += 5;
      reasons.push(`Creator wallet has launched ${creatorPriorLaunches} other tokens`);
    }
  }

  riskScore = Math.min(riskScore, 100);
  const riskLevel = riskScore <= 20 ? "LOW" : riskScore <= 50 ? "MEDIUM" : "HIGH";

  if (reasons.length === 0) {
    reasons.push("No red flags found in automated checks");
  }

  return {
    mint_address: mintAddress,
    mint_authority_revoked: mintAuthorityRevoked,
    freeze_authority_revoked: freezeAuthorityRevoked,
    top10_holder_pct: top10HolderPct,
    creator_prior_launches: creatorPriorLaunches,
    risk_score: riskScore,
    risk_level: riskLevel,
    reasons: JSON.stringify(reasons),
    error: errorMsg,
    checked_at: Date.now(),
  };
}
