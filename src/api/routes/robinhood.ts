import { Router } from "express";
import { getRobinhoodTokens, addManualWatchToken } from "../../db/db.js";
import { robinhoodEvents } from "../../discovery/robinhoodDiscovery.js";

export const robinhoodRouter = Router();

robinhoodRouter.get("/robinhood/tokens", (req, res) => {
  const limit = Number(req.query.limit) || 100;
  res.json(getRobinhoodTokens(limit));
});

robinhoodRouter.post("/robinhood/watch", (req, res) => {
  const { address, label } = req.body ?? {};
  if (!address || typeof address !== "string") {
    res.status(400).json({ error: "address is required" });
    return;
  }
  const added = addManualWatchToken({
    chain: "robinhood",
    address,
    label: typeof label === "string" ? label : null,
    added_at: Date.now(),
  });
  res.json({ added });
});

robinhoodRouter.get("/robinhood/stream", (req, res) => {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.flushHeaders();

  const onNewToken = (record: unknown) => {
    res.write(`event: new-robinhood-token\ndata: ${JSON.stringify(record)}\n\n`);
  };
  const onUpdated = (record: unknown) => {
    res.write(`event: robinhood-updated\ndata: ${JSON.stringify(record)}\n\n`);
  };

  robinhoodEvents.on("new-robinhood-token", onNewToken);
  robinhoodEvents.on("robinhood-updated", onUpdated);

  const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 15_000);

  req.on("close", () => {
    clearInterval(heartbeat);
    robinhoodEvents.off("new-robinhood-token", onNewToken);
    robinhoodEvents.off("robinhood-updated", onUpdated);
  });
});
