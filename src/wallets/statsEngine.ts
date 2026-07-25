import {
  getDistinctTradedWallets,
  getBuysForWallet,
  getEntryMarketCap,
  getPeakMarketCapSince,
  upsertWalletStats,
} from "../db/db.js";

interface StatsConfig {
  minTradesForSmart: number;
  winRoiThreshold: number;
  minWinRate: number;
}

let timer: NodeJS.Timeout | null = null;

function computeWalletStats(walletAddress: string, config: StatsConfig): void {
  const buys = getBuysForWallet(walletAddress);
  const rois: number[] = [];

  for (const buy of buys) {
    const entryMc = getEntryMarketCap(buy.mint_address, buy.traded_at);
    const peakMc = getPeakMarketCapSince(buy.mint_address, buy.traded_at);
    if (!entryMc || !peakMc || entryMc <= 0) continue; // no market data yet for this trade
    rois.push(peakMc / entryMc);
  }

  if (rois.length === 0) return; // nothing gradeable yet — leave untagged

  const winCount = rois.filter((r) => r >= config.winRoiThreshold).length;
  const avgRoi = rois.reduce((sum, r) => sum + r, 0) / rois.length;
  const winRate = winCount / rois.length;
  const isSmart = rois.length >= config.minTradesForSmart && winRate >= config.minWinRate;

  upsertWalletStats({
    wallet_address: walletAddress,
    trade_count: rois.length,
    win_count: winCount,
    avg_roi: avgRoi,
    is_smart: isSmart ? 1 : 0,
    updated_at: Date.now(),
  });
}

export function startStatsEngine(intervalMs: number, config: StatsConfig): void {
  timer = setInterval(() => {
    const wallets = getDistinctTradedWallets();
    for (const wallet of wallets) {
      computeWalletStats(wallet, config);
    }
    if (wallets.length > 0) {
      console.log(`[wallets] recomputed stats for ${wallets.length} wallets`);
    }
  }, intervalMs);

  console.log(
    `[wallets] stats engine started (interval=${intervalMs}ms, min trades=${config.minTradesForSmart}, win roi>=${config.winRoiThreshold}x, min win rate=${config.minWinRate})`
  );
}

export function stopStatsEngine(): void {
  if (timer) clearInterval(timer);
}
