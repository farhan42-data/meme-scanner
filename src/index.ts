import "dotenv/config";
import { createServer } from "./api/server.js";
import { startDiscovery } from "./discovery/ingest.js";
import { configureHelius } from "./safety/heliusClient.js";
import { startSafetyQueue } from "./safety/queue.js";
import { startMarketPoller } from "./market/poller.js";
import { startTradePoller } from "./wallets/tradePoller.js";
import { startStatsEngine } from "./wallets/statsEngine.js";
import { startScoreLoop } from "./scoring/scoreLoop.js";
import { startPaperTradingLoop } from "./paper/tradingLoop.js";
import { startRobinhoodDiscovery } from "./discovery/robinhoodDiscovery.js";

const PORT = Number(process.env.PORT) || 4000;
const PUMPPORTAL_WS_URL = process.env.PUMPPORTAL_WS_URL || "wss://pumpportal.fun/api/data";
const SAFETY_CHECK_INTERVAL_MS = Number(process.env.SAFETY_CHECK_INTERVAL_MS) || 3000;
const SAFETY_QUEUE_MAX_SIZE = Number(process.env.SAFETY_QUEUE_MAX_SIZE) || 500;
const MARKET_POLL_INTERVAL_MS = Number(process.env.MARKET_POLL_INTERVAL_MS) || 5000;
const MARKET_TRACK_WINDOW_MINUTES = Number(process.env.MARKET_TRACK_WINDOW_MINUTES) || 30;
const WALLET_TRADE_POLL_INTERVAL_MS = Number(process.env.WALLET_TRADE_POLL_INTERVAL_MS) || 4000;
const WALLET_STATS_INTERVAL_MS = Number(process.env.WALLET_STATS_INTERVAL_MS) || 60000;
const WALLET_MIN_TRADES_FOR_SMART = Number(process.env.WALLET_MIN_TRADES_FOR_SMART) || 5;
const WALLET_WIN_ROI_THRESHOLD = Number(process.env.WALLET_WIN_ROI_THRESHOLD) || 1.5;
const WALLET_MIN_WIN_RATE = Number(process.env.WALLET_MIN_WIN_RATE) || 0.5;
const SCORE_INTERVAL_MS = Number(process.env.SCORE_INTERVAL_MS) || 5000;
const SCORE_BUY_MIN = Number(process.env.SCORE_BUY_MIN) || 65;
const SCORE_WATCH_MIN = Number(process.env.SCORE_WATCH_MIN) || 40;
const PAPER_LOOP_INTERVAL_MS = Number(process.env.PAPER_LOOP_INTERVAL_MS) || 5000;
const PAPER_POSITION_SIZE_SOL = Number(process.env.PAPER_POSITION_SIZE_SOL) || 1;
const PAPER_MAX_OPEN_POSITIONS = Number(process.env.PAPER_MAX_OPEN_POSITIONS) || 10;
const PAPER_TRAILING_STOP_PCT = Number(process.env.PAPER_TRAILING_STOP_PCT) || 25;
const PAPER_HARD_STOP_LOSS_PCT = Number(process.env.PAPER_HARD_STOP_LOSS_PCT) || 40;
const PAPER_MAX_HOLD_MINUTES = Number(process.env.PAPER_MAX_HOLD_MINUTES) || 60;
const ROBINHOOD_POLL_INTERVAL_MS = Number(process.env.ROBINHOOD_POLL_INTERVAL_MS) || 45000;

startDiscovery(PUMPPORTAL_WS_URL);

if (process.env.HELIUS_API_KEY) {
  configureHelius(process.env.HELIUS_API_KEY);
}
startSafetyQueue(SAFETY_CHECK_INTERVAL_MS, SAFETY_QUEUE_MAX_SIZE);
startMarketPoller(MARKET_POLL_INTERVAL_MS, MARKET_TRACK_WINDOW_MINUTES * 60_000);
startTradePoller(WALLET_TRADE_POLL_INTERVAL_MS, MARKET_TRACK_WINDOW_MINUTES * 60_000);
startStatsEngine(WALLET_STATS_INTERVAL_MS, {
  minTradesForSmart: WALLET_MIN_TRADES_FOR_SMART,
  winRoiThreshold: WALLET_WIN_ROI_THRESHOLD,
  minWinRate: WALLET_MIN_WIN_RATE,
});
startScoreLoop(SCORE_INTERVAL_MS, MARKET_TRACK_WINDOW_MINUTES * 60_000, {
  buyMin: SCORE_BUY_MIN,
  watchMin: SCORE_WATCH_MIN,
});
startPaperTradingLoop(PAPER_LOOP_INTERVAL_MS, MARKET_TRACK_WINDOW_MINUTES * 60_000, {
  positionSizeSol: PAPER_POSITION_SIZE_SOL,
  maxOpenPositions: PAPER_MAX_OPEN_POSITIONS,
  trailingStopPct: PAPER_TRAILING_STOP_PCT,
  hardStopLossPct: PAPER_HARD_STOP_LOSS_PCT,
  maxHoldMinutes: PAPER_MAX_HOLD_MINUTES,
});
startRobinhoodDiscovery(ROBINHOOD_POLL_INTERVAL_MS);

const app = createServer();
app.listen(PORT, () => {
  console.log(`[server] dashboard running at http://localhost:${PORT}`);
});
