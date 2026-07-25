import express from "express";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tokensRouter } from "./routes/tokens.js";
import { paperRouter } from "./routes/paper.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export function createServer() {
  const app = express();
  app.use("/api", tokensRouter);
  app.use("/api", paperRouter);
  app.use(express.static(join(__dirname, "..", "..", "public")));
  return app;
}
