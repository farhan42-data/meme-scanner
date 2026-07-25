import { Router } from "express";
import { getRecentTokensWithSafety, getBuyerSummaryForMint } from "../../db/db.js";
import { tokenEvents } from "../../discovery/ingest.js";

export const tokensRouter = Router();

tokensRouter.get("/tokens", (req, res) => {
  const limit = Number(req.query.limit) || 100;
  const tokens = getRecentTokensWithSafety(limit);
  const enriched = tokens.map((t) => ({
    ...t,
    ...getBuyerSummaryForMint(t.mint_address as string),
  }));
  res.json(enriched);
});

tokensRouter.get("/stream", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();

  const onNewToken = (record: unknown) => {
    res.write(`event: new-token\ndata: ${JSON.stringify(record)}\n\n`);
  };
  const onSafetyChecked = (record: unknown) => {
    res.write(`event: safety-checked\ndata: ${JSON.stringify(record)}\n\n`);
  };
  const onMarketUpdated = (record: unknown) => {
    res.write(`event: market-updated\ndata: ${JSON.stringify(record)}\n\n`);
  };
  const onWalletTrade = (record: { mint_address: string; side: string }) => {
    if (record.side !== "buy") return;
    res.write(
      `event: wallet-trade\ndata: ${JSON.stringify({
        mint_address: record.mint_address,
        ...getBuyerSummaryForMint(record.mint_address),
      })}\n\n`
    );
  };
  const onScoreUpdated = (record: unknown) => {
    res.write(`event: score-updated\ndata: ${JSON.stringify(record)}\n\n`);
  };
  const onPositionOpened = (record: unknown) => {
    res.write(`event: position-opened\ndata: ${JSON.stringify(record)}\n\n`);
  };
  const onPositionClosed = (record: unknown) => {
    res.write(`event: position-closed\ndata: ${JSON.stringify(record)}\n\n`);
  };

  tokenEvents.on("new-token", onNewToken);
  tokenEvents.on("safety-checked", onSafetyChecked);
  tokenEvents.on("market-updated", onMarketUpdated);
  tokenEvents.on("wallet-trade", onWalletTrade);
  tokenEvents.on("score-updated", onScoreUpdated);
  tokenEvents.on("position-opened", onPositionOpened);
  tokenEvents.on("position-closed", onPositionClosed);

  const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15_000);

  req.on("close", () => {
    clearInterval(heartbeat);
    tokenEvents.off("new-token", onNewToken);
    tokenEvents.off("safety-checked", onSafetyChecked);
    tokenEvents.off("market-updated", onMarketUpdated);
    tokenEvents.off("wallet-trade", onWalletTrade);
    tokenEvents.off("score-updated", onScoreUpdated);
    tokenEvents.off("position-opened", onPositionOpened);
    tokenEvents.off("position-closed", onPositionClosed);
  });
});
