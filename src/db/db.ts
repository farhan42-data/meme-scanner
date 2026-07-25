import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DB_PATH = join(__dirname, "..", "..", "data", "scanner.db");

mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");

const schema = readFileSync(join(__dirname, "schema.sql"), "utf-8");
db.exec(schema);

// CREATE TABLE IF NOT EXISTS doesn't add new columns to a table that already
// existed before this column was introduced — patch it in for databases
// created by earlier versions of this app.
const tokensColumns = (db.prepare("PRAGMA table_info(tokens)").all() as { name: string }[]).map((c) => c.name);
if (!tokensColumns.includes("chain")) {
  db.exec("ALTER TABLE tokens ADD COLUMN chain TEXT NOT NULL DEFAULT 'solana'");
}

export interface TokenRecord {
  mint_address: string;
  name: string | null;
  ticker: string | null;
  creator_wallet: string | null;
  initial_market_cap: number | null;
  launch_time: number | null;
  metadata_uri: string | null;
  image_url: string | null;
  raw_payload: string;
  discovered_at: number;
  chain?: string;
}

const insertStmt = db.prepare(`
  INSERT INTO tokens (
    mint_address, name, ticker, creator_wallet, initial_market_cap,
    launch_time, metadata_uri, image_url, raw_payload, discovered_at, chain
  ) VALUES (
    @mint_address, @name, @ticker, @creator_wallet, @initial_market_cap,
    @launch_time, @metadata_uri, @image_url, @raw_payload, @discovered_at, @chain
  )
  ON CONFLICT(mint_address) DO NOTHING
`);

export function insertToken(record: TokenRecord): boolean {
  const result = insertStmt.run({ ...record, chain: record.chain ?? "solana" });
  return Number(result.changes) > 0;
}

const recentStmt = db.prepare(`
  SELECT * FROM tokens ORDER BY discovered_at DESC LIMIT ?
`);

export function getRecentTokens(limit = 100): TokenRecord[] {
  return recentStmt.all(limit) as unknown as TokenRecord[];
}

export interface SafetyCheckRecord {
  mint_address: string;
  mint_authority_revoked: 0 | 1 | null;
  freeze_authority_revoked: 0 | 1 | null;
  top10_holder_pct: number | null;
  creator_prior_launches: number | null;
  risk_score: number;
  risk_level: string;
  reasons: string;
  error: string | null;
  checked_at: number;
}

const upsertSafetyStmt = db.prepare(`
  INSERT INTO safety_checks (
    mint_address, mint_authority_revoked, freeze_authority_revoked,
    top10_holder_pct, creator_prior_launches, risk_score, risk_level,
    reasons, error, checked_at
  ) VALUES (
    @mint_address, @mint_authority_revoked, @freeze_authority_revoked,
    @top10_holder_pct, @creator_prior_launches, @risk_score, @risk_level,
    @reasons, @error, @checked_at
  )
  ON CONFLICT(mint_address) DO UPDATE SET
    mint_authority_revoked = excluded.mint_authority_revoked,
    freeze_authority_revoked = excluded.freeze_authority_revoked,
    top10_holder_pct = excluded.top10_holder_pct,
    creator_prior_launches = excluded.creator_prior_launches,
    risk_score = excluded.risk_score,
    risk_level = excluded.risk_level,
    reasons = excluded.reasons,
    error = excluded.error,
    checked_at = excluded.checked_at
`);

export function upsertSafetyCheck(record: SafetyCheckRecord): void {
  upsertSafetyStmt.run({ ...record });
}

const countByCreatorStmt = db.prepare(`
  SELECT COUNT(*) AS count FROM tokens WHERE creator_wallet = ? AND mint_address != ? AND chain = 'solana'
`);

export function countPriorLaunchesByCreator(creatorWallet: string, excludeMint: string): number {
  const row = countByCreatorStmt.get(creatorWallet, excludeMint) as { count: number };
  return row.count;
}

const recentWithSafetyStmt = db.prepare(`
  SELECT t.*,
    s.risk_score, s.risk_level, s.reasons AS risk_reasons,
    s.mint_authority_revoked, s.freeze_authority_revoked,
    s.top10_holder_pct, s.creator_prior_launches, s.checked_at AS safety_checked_at,
    ms.price_usd, ms.market_cap_usd, ms.liquidity_usd, ms.volume_m5, ms.volume_h1,
    ms.volume_h24, ms.price_change_h24, ms.dex_id, ms.captured_at AS market_captured_at,
    sc.overall_score, sc.verdict, sc.safety_subscore, sc.wallet_subscore,
    sc.momentum_subscore, sc.liquidity_subscore, sc.reasons AS score_reasons,
    sc.computed_at AS score_computed_at
  FROM tokens t
  LEFT JOIN safety_checks s ON s.mint_address = t.mint_address
  LEFT JOIN (
    SELECT m1.* FROM market_snapshots m1
    WHERE m1.captured_at = (
      SELECT MAX(m2.captured_at) FROM market_snapshots m2 WHERE m2.mint_address = m1.mint_address
    )
  ) ms ON ms.mint_address = t.mint_address
  LEFT JOIN scores sc ON sc.mint_address = t.mint_address
  WHERE t.chain = 'solana'
  ORDER BY t.discovered_at DESC LIMIT ?
`);

export function getRecentTokensWithSafety(limit = 100): Record<string, unknown>[] {
  return recentWithSafetyStmt.all(limit) as unknown as Record<string, unknown>[];
}

export interface MarketSnapshotRecord {
  mint_address: string;
  price_usd: number | null;
  market_cap_usd: number | null;
  liquidity_usd: number | null;
  volume_m5: number | null;
  volume_h1: number | null;
  volume_h24: number | null;
  price_change_h24: number | null;
  dex_id: string | null;
  captured_at: number;
}

const insertMarketSnapshotStmt = db.prepare(`
  INSERT INTO market_snapshots (
    mint_address, price_usd, market_cap_usd, liquidity_usd,
    volume_m5, volume_h1, volume_h24, price_change_h24, dex_id, captured_at
  ) VALUES (
    @mint_address, @price_usd, @market_cap_usd, @liquidity_usd,
    @volume_m5, @volume_h1, @volume_h24, @price_change_h24, @dex_id, @captured_at
  )
`);

export function insertMarketSnapshot(record: MarketSnapshotRecord): void {
  insertMarketSnapshotStmt.run({ ...record });
}

const trackedMintsStmt = db.prepare(`
  SELECT mint_address FROM tokens WHERE discovered_at >= ? AND chain = 'solana' ORDER BY discovered_at DESC
`);

export function getTrackedMints(sinceMs: number): string[] {
  const rows = trackedMintsStmt.all(sinceMs) as { mint_address: string }[];
  return rows.map((r) => r.mint_address);
}

const trackedMintsWithCurveStmt = db.prepare(`
  SELECT mint_address, json_extract(raw_payload, '$.bondingCurveKey') AS bonding_curve_key
  FROM tokens WHERE discovered_at >= ? AND chain = 'solana' ORDER BY discovered_at DESC
`);

export function getTrackedMintsWithBondingCurve(
  sinceMs: number
): { mint_address: string; bonding_curve_key: string | null }[] {
  return trackedMintsWithCurveStmt.all(sinceMs) as {
    mint_address: string;
    bonding_curve_key: string | null;
  }[];
}

export interface WalletTradeRecord {
  signature: string;
  mint_address: string;
  wallet_address: string;
  side: "buy" | "sell";
  token_amount: number | null;
  sol_amount: number | null;
  traded_at: number;
}

const insertWalletTradeStmt = db.prepare(`
  INSERT INTO wallet_trades (
    signature, mint_address, wallet_address, side, token_amount, sol_amount, traded_at
  ) VALUES (
    @signature, @mint_address, @wallet_address, @side, @token_amount, @sol_amount, @traded_at
  )
  ON CONFLICT(signature) DO NOTHING
`);

export function insertWalletTrade(record: WalletTradeRecord): boolean {
  const result = insertWalletTradeStmt.run({ ...record });
  return Number(result.changes) > 0;
}

const walletsForMintStmt = db.prepare(`
  SELECT DISTINCT wt.wallet_address, ws.is_smart
  FROM wallet_trades wt
  LEFT JOIN wallet_stats ws ON ws.wallet_address = wt.wallet_address
  WHERE wt.mint_address = ? AND wt.side = 'buy'
`);

export function getBuyersForMint(mintAddress: string): { wallet_address: string; is_smart: 0 | 1 | null }[] {
  return walletsForMintStmt.all(mintAddress) as { wallet_address: string; is_smart: 0 | 1 | null }[];
}

export interface BuyerSummary {
  buyer_count: number;
  smart_buyer_count: number;
}

export function getBuyerSummaryForMint(mintAddress: string): BuyerSummary {
  const buyers = getBuyersForMint(mintAddress);
  return {
    buyer_count: buyers.length,
    smart_buyer_count: buyers.filter((b) => b.is_smart === 1).length,
  };
}

export interface WalletStatsRecord {
  wallet_address: string;
  trade_count: number;
  win_count: number;
  avg_roi: number | null;
  is_smart: 0 | 1;
  updated_at: number;
}

const upsertWalletStatsStmt = db.prepare(`
  INSERT INTO wallet_stats (wallet_address, trade_count, win_count, avg_roi, is_smart, updated_at)
  VALUES (@wallet_address, @trade_count, @win_count, @avg_roi, @is_smart, @updated_at)
  ON CONFLICT(wallet_address) DO UPDATE SET
    trade_count = excluded.trade_count,
    win_count = excluded.win_count,
    avg_roi = excluded.avg_roi,
    is_smart = excluded.is_smart,
    updated_at = excluded.updated_at
`);

export function upsertWalletStats(record: WalletStatsRecord): void {
  upsertWalletStatsStmt.run({ ...record });
}

const distinctTradedWalletsStmt = db.prepare(`SELECT DISTINCT wallet_address FROM wallet_trades WHERE side = 'buy'`);

export function getDistinctTradedWallets(): string[] {
  const rows = distinctTradedWalletsStmt.all() as { wallet_address: string }[];
  return rows.map((r) => r.wallet_address);
}

const buysForWalletStmt = db.prepare(`
  SELECT mint_address, traded_at FROM wallet_trades WHERE wallet_address = ? AND side = 'buy'
`);

export function getBuysForWallet(walletAddress: string): { mint_address: string; traded_at: number }[] {
  return buysForWalletStmt.all(walletAddress) as { mint_address: string; traded_at: number }[];
}

const marketCapNearStmt = db.prepare(`
  SELECT market_cap_usd FROM market_snapshots
  WHERE mint_address = ? AND captured_at >= ?
  ORDER BY captured_at ASC LIMIT 1
`);

export function getEntryMarketCap(mintAddress: string, atOrAfterMs: number): number | null {
  const row = marketCapNearStmt.get(mintAddress, atOrAfterMs) as { market_cap_usd: number | null } | undefined;
  return row?.market_cap_usd ?? null;
}

const peakMarketCapStmt = db.prepare(`
  SELECT MAX(market_cap_usd) AS peak FROM market_snapshots WHERE mint_address = ? AND captured_at >= ?
`);

export function getPeakMarketCapSince(mintAddress: string, sinceMs: number): number | null {
  const row = peakMarketCapStmt.get(mintAddress, sinceMs) as { peak: number | null };
  return row.peak;
}

export interface ScoringInput {
  mint_address: string;
  discovered_at: number;
  risk_score: number | null;
  latest_mc: number | null;
  liquidity_usd: number | null;
  earliest_mc: number | null;
}

const scoringInputsStmt = db.prepare(`
  SELECT t.mint_address, t.discovered_at, s.risk_score,
    latest.market_cap_usd AS latest_mc, latest.liquidity_usd,
    earliest.market_cap_usd AS earliest_mc
  FROM tokens t
  LEFT JOIN safety_checks s ON s.mint_address = t.mint_address
  LEFT JOIN (
    SELECT m1.mint_address, m1.market_cap_usd, m1.liquidity_usd FROM market_snapshots m1
    WHERE m1.captured_at = (SELECT MAX(m2.captured_at) FROM market_snapshots m2 WHERE m2.mint_address = m1.mint_address)
  ) latest ON latest.mint_address = t.mint_address
  LEFT JOIN (
    SELECT m1.mint_address, m1.market_cap_usd FROM market_snapshots m1
    WHERE m1.captured_at = (SELECT MIN(m2.captured_at) FROM market_snapshots m2 WHERE m2.mint_address = m1.mint_address)
  ) earliest ON earliest.mint_address = t.mint_address
  WHERE t.discovered_at >= ? AND t.chain = 'solana'
`);

export function getScoringInputs(sinceMs: number): ScoringInput[] {
  return scoringInputsStmt.all(sinceMs) as unknown as ScoringInput[];
}

export interface ScoreRecord {
  mint_address: string;
  overall_score: number;
  verdict: string;
  safety_subscore: number | null;
  wallet_subscore: number | null;
  momentum_subscore: number | null;
  liquidity_subscore: number | null;
  reasons: string;
  computed_at: number;
}

const upsertScoreStmt = db.prepare(`
  INSERT INTO scores (
    mint_address, overall_score, verdict, safety_subscore, wallet_subscore,
    momentum_subscore, liquidity_subscore, reasons, computed_at
  ) VALUES (
    @mint_address, @overall_score, @verdict, @safety_subscore, @wallet_subscore,
    @momentum_subscore, @liquidity_subscore, @reasons, @computed_at
  )
  ON CONFLICT(mint_address) DO UPDATE SET
    overall_score = excluded.overall_score,
    verdict = excluded.verdict,
    safety_subscore = excluded.safety_subscore,
    wallet_subscore = excluded.wallet_subscore,
    momentum_subscore = excluded.momentum_subscore,
    liquidity_subscore = excluded.liquidity_subscore,
    reasons = excluded.reasons,
    computed_at = excluded.computed_at
`);

export function upsertScore(record: ScoreRecord): void {
  upsertScoreStmt.run({ ...record });
}

export interface NewPaperPosition {
  mint_address: string;
  entry_price_usd: number;
  entry_mc_usd: number | null;
  entry_score: number | null;
  entry_time: number;
  size_sol: number;
}

const insertPositionStmt = db.prepare(`
  INSERT INTO paper_positions (
    mint_address, status, entry_price_usd, entry_mc_usd, entry_score,
    entry_time, size_sol, peak_price_usd
  ) VALUES (
    @mint_address, 'open', @entry_price_usd, @entry_mc_usd, @entry_score,
    @entry_time, @size_sol, @entry_price_usd
  )
`);

export function openPaperPosition(record: NewPaperPosition): void {
  insertPositionStmt.run({ ...record });
}

const openPositionForMintStmt = db.prepare(`
  SELECT 1 FROM paper_positions WHERE mint_address = ? AND status = 'open' LIMIT 1
`);

export function hasOpenPositionForMint(mintAddress: string): boolean {
  return openPositionForMintStmt.get(mintAddress) !== undefined;
}

const countOpenPositionsStmt = db.prepare(`SELECT COUNT(*) AS c FROM paper_positions WHERE status = 'open'`);

export function countOpenPositions(): number {
  return (countOpenPositionsStmt.get() as { c: number }).c;
}

export interface OpenPaperPosition {
  id: number;
  mint_address: string;
  entry_price_usd: number;
  entry_mc_usd: number | null;
  entry_score: number | null;
  entry_time: number;
  size_sol: number;
  peak_price_usd: number;
}

const openPositionsStmt = db.prepare(`SELECT * FROM paper_positions WHERE status = 'open'`);

export function getOpenPositions(): OpenPaperPosition[] {
  return openPositionsStmt.all() as unknown as OpenPaperPosition[];
}

const updatePeakStmt = db.prepare(`UPDATE paper_positions SET peak_price_usd = ? WHERE id = ?`);

export function updatePositionPeak(id: number, peakPriceUsd: number): void {
  updatePeakStmt.run(peakPriceUsd, id);
}

const closePositionStmt = db.prepare(`
  UPDATE paper_positions SET
    status = 'closed', exit_price_usd = @exit_price_usd, exit_mc_usd = @exit_mc_usd,
    exit_time = @exit_time, exit_reason = @exit_reason, pnl_pct = @pnl_pct
  WHERE id = @id
`);

export interface ClosePaperPosition {
  id: number;
  exit_price_usd: number;
  exit_mc_usd: number | null;
  exit_time: number;
  exit_reason: string;
  pnl_pct: number;
}

export function closePaperPosition(record: ClosePaperPosition): void {
  closePositionStmt.run({ ...record });
}

const smartSellSinceStmt = db.prepare(`
  SELECT 1 FROM wallet_trades wt
  JOIN wallet_stats ws ON ws.wallet_address = wt.wallet_address
  WHERE wt.mint_address = ? AND wt.side = 'sell' AND wt.traded_at > ? AND ws.is_smart = 1
  LIMIT 1
`);

export function hasSmartWalletSellSince(mintAddress: string, sinceMs: number): boolean {
  return smartSellSinceStmt.get(mintAddress, sinceMs) !== undefined;
}

const latestPriceStmt = db.prepare(`
  SELECT price_usd, market_cap_usd FROM market_snapshots
  WHERE mint_address = ? ORDER BY captured_at DESC LIMIT 1
`);

export function getLatestPrice(mintAddress: string): { price_usd: number | null; market_cap_usd: number | null } | null {
  return (latestPriceStmt.get(mintAddress) as { price_usd: number | null; market_cap_usd: number | null }) ?? null;
}

const buyVerdictCandidatesStmt = db.prepare(`
  SELECT sc.mint_address, sc.overall_score FROM scores sc
  JOIN tokens t ON t.mint_address = sc.mint_address
  WHERE sc.verdict = 'BUY'
  AND t.discovered_at >= ?
  AND sc.mint_address NOT IN (SELECT mint_address FROM paper_positions WHERE status = 'open')
`);

export function getBuyVerdictCandidates(sinceMs: number): { mint_address: string; overall_score: number }[] {
  return buyVerdictCandidatesStmt.all(sinceMs) as { mint_address: string; overall_score: number }[];
}

const verdictForMintStmt = db.prepare(`SELECT verdict FROM scores WHERE mint_address = ?`);

export function getVerdictForMint(mintAddress: string): string | null {
  const row = verdictForMintStmt.get(mintAddress) as { verdict: string } | undefined;
  return row?.verdict ?? null;
}

const recentPositionsStmt = db.prepare(`
  SELECT p.*, t.name, t.ticker FROM paper_positions p
  LEFT JOIN tokens t ON t.mint_address = p.mint_address
  ORDER BY p.entry_time DESC LIMIT ?
`);

export function getRecentPositions(limit = 100): Record<string, unknown>[] {
  return recentPositionsStmt.all(limit) as unknown as Record<string, unknown>[];
}

const paperStatsStmt = db.prepare(`
  SELECT
    COUNT(*) AS total_closed,
    SUM(CASE WHEN pnl_pct > 0 THEN 1 ELSE 0 END) AS wins,
    AVG(pnl_pct) AS avg_pnl_pct
  FROM paper_positions WHERE status = 'closed'
`);

export interface PaperStats {
  total_closed: number;
  wins: number;
  avg_pnl_pct: number | null;
}

export function getPaperStats(): PaperStats {
  return paperStatsStmt.get() as unknown as PaperStats;
}

export interface ManualWatchToken {
  chain: string;
  address: string;
  label: string | null;
  added_at: number;
}

const insertWatchTokenStmt = db.prepare(`
  INSERT INTO manual_watch_tokens (chain, address, label, added_at)
  VALUES (@chain, @address, @label, @added_at)
  ON CONFLICT(chain, address) DO NOTHING
`);

export function addManualWatchToken(record: ManualWatchToken): boolean {
  const result = insertWatchTokenStmt.run({ ...record });
  return Number(result.changes) > 0;
}

const watchTokensForChainStmt = db.prepare(`SELECT * FROM manual_watch_tokens WHERE chain = ?`);

export function getManualWatchTokens(chain: string): ManualWatchToken[] {
  return watchTokensForChainStmt.all(chain) as unknown as ManualWatchToken[];
}

export interface RobinhoodCheckRecord {
  mint_address: string;
  name_collision_count: number | null;
  liquidity_usd: number | null;
  pair_age_minutes: number | null;
  volume_liquidity_ratio: number | null;
  risk_score: number;
  risk_level: string;
  reasons: string;
  checked_at: number;
}

const upsertRobinhoodCheckStmt = db.prepare(`
  INSERT INTO robinhood_checks (
    mint_address, name_collision_count, liquidity_usd, pair_age_minutes,
    volume_liquidity_ratio, risk_score, risk_level, reasons, checked_at
  ) VALUES (
    @mint_address, @name_collision_count, @liquidity_usd, @pair_age_minutes,
    @volume_liquidity_ratio, @risk_score, @risk_level, @reasons, @checked_at
  )
  ON CONFLICT(mint_address) DO UPDATE SET
    name_collision_count = excluded.name_collision_count,
    liquidity_usd = excluded.liquidity_usd,
    pair_age_minutes = excluded.pair_age_minutes,
    volume_liquidity_ratio = excluded.volume_liquidity_ratio,
    risk_score = excluded.risk_score,
    risk_level = excluded.risk_level,
    reasons = excluded.reasons,
    checked_at = excluded.checked_at
`);

export function upsertRobinhoodCheck(record: RobinhoodCheckRecord): void {
  upsertRobinhoodCheckStmt.run({ ...record });
}

const robinhoodTokensStmt = db.prepare(`
  SELECT t.*,
    ms.price_usd, ms.market_cap_usd, ms.liquidity_usd AS latest_liquidity_usd,
    ms.volume_m5, ms.volume_h1, ms.volume_h24, ms.price_change_h24, ms.dex_id,
    rc.name_collision_count, rc.pair_age_minutes, rc.volume_liquidity_ratio,
    rc.risk_score, rc.risk_level, rc.reasons AS risk_reasons, rc.checked_at AS risk_checked_at
  FROM tokens t
  LEFT JOIN (
    SELECT m1.* FROM market_snapshots m1
    WHERE m1.captured_at = (SELECT MAX(m2.captured_at) FROM market_snapshots m2 WHERE m2.mint_address = m1.mint_address)
  ) ms ON ms.mint_address = t.mint_address
  LEFT JOIN robinhood_checks rc ON rc.mint_address = t.mint_address
  WHERE t.chain = 'robinhood'
  ORDER BY t.discovered_at DESC LIMIT ?
`);

export function getRobinhoodTokens(limit = 100): Record<string, unknown>[] {
  return robinhoodTokensStmt.all(limit) as unknown as Record<string, unknown>[];
}
