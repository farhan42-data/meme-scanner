# memecoin-scanner

Live discovery pipeline for new Solana meme-coin (pump.fun) launches. This is
**Milestone 1** of a larger planned system (safety scoring, wallet tracking,
paper trading) — see the project plan for the full roadmap. Right now it only
does one thing: ingest every new pump.fun token in real time and show it on a
live dashboard. **No trading, no wallet keys, read-only.**

## Setup

```bash
npm install
cp .env.example .env
npm run dev
```

Then open http://localhost:4000 — new tokens should appear within seconds of
launch, newest first. Data persists in `data/scanner.db` (SQLite) across
restarts.

## What's next (not built yet)

- Safety/rug-check scoring (mint/freeze authority, holder concentration, creator history)
- Market/momentum tracking (DexScreener + pump.fun bonding-curve trade stream)
- Smart-wallet tracking (requires a free Helius API key)
- Combined scoring engine
- Paper trading (simulated positions, no real funds)
