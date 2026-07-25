import { Router } from "express";
import { getRecentPositions, getPaperStats } from "../../db/db.js";

export const paperRouter = Router();

paperRouter.get("/paper/positions", (req, res) => {
  const limit = Number(req.query.limit) || 100;
  res.json(getRecentPositions(limit));
});

paperRouter.get("/paper/stats", (req, res) => {
  const stats = getPaperStats();
  const winRate = stats.total_closed > 0 ? (stats.wins / stats.total_closed) * 100 : null;
  res.json({ ...stats, win_rate_pct: winRate });
});
