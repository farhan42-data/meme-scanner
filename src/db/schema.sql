CREATE TABLE IF NOT EXISTS tokens (
  mint_address        TEXT PRIMARY KEY,
  name                TEXT,
  ticker              TEXT,
  creator_wallet      TEXT,
  initial_market_cap  REAL,
  launch_time         INTEGER,
  metadata_uri        TEXT,
  image_url           TEXT,
  raw_payload         TEXT NOT NULL,
  discovered_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tokens_discovered_at ON tokens (discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_tokens_creator_wallet ON tokens (creator_wallet);

CREATE TABLE IF NOT EXISTS safety_checks (
  mint_address            TEXT PRIMARY KEY REFERENCES tokens(mint_address),
  mint_authority_revoked  INTEGER,
  freeze_authority_revoked INTEGER,
  top10_holder_pct        REAL,
  creator_prior_launches  INTEGER,
  risk_score              INTEGER NOT NULL,
  risk_level              TEXT NOT NULL,
  reasons                 TEXT NOT NULL,
  error                   TEXT,
  checked_at              INTEGER NOT NULL
);

-- Append-only time series (one row per poll per token), not upserted, so we
-- can later chart market cap / volume trending over time per token.
CREATE TABLE IF NOT EXISTS market_snapshots (
  mint_address      TEXT NOT NULL REFERENCES tokens(mint_address),
  price_usd         REAL,
  market_cap_usd    REAL,
  liquidity_usd     REAL,
  volume_m5         REAL,
  volume_h1         REAL,
  volume_h24        REAL,
  price_change_h24  REAL,
  dex_id            TEXT,
  captured_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_market_snapshots_mint_time ON market_snapshots (mint_address, captured_at DESC);

-- One row per parsed buy/sell swap, sourced by polling Helius's parsed
-- transaction history per bonding-curve address (PumpPortal's live trade
-- stream requires a SOL-funded account, so this uses the free Helius tier
-- instead). signature is unique so re-polling overlapping history is safe.
CREATE TABLE IF NOT EXISTS wallet_trades (
  signature       TEXT PRIMARY KEY,
  mint_address    TEXT NOT NULL REFERENCES tokens(mint_address),
  wallet_address  TEXT NOT NULL,
  side            TEXT NOT NULL,
  token_amount    REAL,
  sol_amount      REAL,
  traded_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_trades_wallet ON wallet_trades (wallet_address);
CREATE INDEX IF NOT EXISTS idx_wallet_trades_mint ON wallet_trades (mint_address);

-- Recomputed periodically from wallet_trades + market_snapshots outcomes.
CREATE TABLE IF NOT EXISTS wallet_stats (
  wallet_address  TEXT PRIMARY KEY,
  trade_count     INTEGER NOT NULL,
  win_count       INTEGER NOT NULL,
  avg_roi         REAL,
  is_smart        INTEGER NOT NULL DEFAULT 0,
  updated_at      INTEGER NOT NULL
);

-- Recomputed periodically, purely from data already in the other tables
-- (no external API calls needed). One row per token, upserted in place.
CREATE TABLE IF NOT EXISTS scores (
  mint_address        TEXT PRIMARY KEY REFERENCES tokens(mint_address),
  overall_score       REAL NOT NULL,
  verdict              TEXT NOT NULL,
  safety_subscore      REAL,
  wallet_subscore      REAL,
  momentum_subscore    REAL,
  liquidity_subscore   REAL,
  reasons              TEXT NOT NULL,
  computed_at          INTEGER NOT NULL
);

-- Simulated positions only. No real funds, no real wallet, ever.
CREATE TABLE IF NOT EXISTS paper_positions (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  mint_address      TEXT NOT NULL REFERENCES tokens(mint_address),
  status            TEXT NOT NULL DEFAULT 'open',
  entry_price_usd   REAL NOT NULL,
  entry_mc_usd      REAL,
  entry_score       REAL,
  entry_time        INTEGER NOT NULL,
  size_sol          REAL NOT NULL,
  peak_price_usd    REAL NOT NULL,
  exit_price_usd    REAL,
  exit_mc_usd       REAL,
  exit_time         INTEGER,
  exit_reason       TEXT,
  pnl_pct           REAL
);

CREATE INDEX IF NOT EXISTS idx_paper_positions_status ON paper_positions (status);
CREATE INDEX IF NOT EXISTS idx_paper_positions_mint ON paper_positions (mint_address);
