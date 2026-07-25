import { tokenEvents } from "../discovery/ingest.js";
import { upsertSafetyCheck, type TokenRecord } from "../db/db.js";
import { runRugCheck, MintNotFoundError } from "./rugCheck.js";
import { isHeliusConfigured } from "./heliusClient.js";

const MAX_MINT_LOOKUP_ATTEMPTS = 6;

interface QueueItem {
  mint_address: string;
  creator_wallet: string | null;
  attempts: number;
}

const queue: QueueItem[] = [];
let processing = false;
let timer: NodeJS.Timeout | null = null;

export function enqueueSafetyCheck(token: TokenRecord, maxQueueSize: number): void {
  if (queue.length >= maxQueueSize) {
    const dropped = queue.shift();
    console.warn(`[safety] queue full (${maxQueueSize}), dropped oldest pending check: ${dropped?.mint_address}`);
  }
  queue.push({ mint_address: token.mint_address, creator_wallet: token.creator_wallet, attempts: 0 });
}

async function processNext(): Promise<void> {
  if (processing) return;
  const item = queue.shift();
  if (!item) return;

  processing = true;
  try {
    const result = await runRugCheck(item.mint_address, item.creator_wallet);
    upsertSafetyCheck(result);
    console.log(
      `[safety] ${item.mint_address} -> ${result.risk_level} (${result.risk_score}/100)`
    );
    tokenEvents.emit("safety-checked", result);
  } catch (err) {
    if (err instanceof MintNotFoundError) {
      item.attempts += 1;
      if (item.attempts < MAX_MINT_LOOKUP_ATTEMPTS) {
        queue.push(item);
      } else {
        console.warn(`[safety] giving up on ${item.mint_address} — mint never became visible after ${item.attempts} attempts`);
        const fallback = {
          mint_address: item.mint_address,
          mint_authority_revoked: null,
          freeze_authority_revoked: null,
          top10_holder_pct: null,
          creator_prior_launches: null,
          risk_score: 20,
          risk_level: "LOW",
          reasons: JSON.stringify(["Mint account never became visible on RPC after retries"]),
          error: "mint_not_found_after_retries",
          checked_at: Date.now(),
        };
        upsertSafetyCheck(fallback);
        tokenEvents.emit("safety-checked", fallback);
      }
    } else {
      console.error(`[safety] failed to check ${item.mint_address}:`, err);
    }
  } finally {
    processing = false;
  }
}

export function startSafetyQueue(intervalMs: number, maxQueueSize: number): void {
  if (!isHeliusConfigured()) {
    console.warn("[safety] HELIUS_API_KEY not set — safety checks disabled");
    return;
  }

  tokenEvents.on("new-token", (token: TokenRecord) => {
    enqueueSafetyCheck(token, maxQueueSize);
  });

  timer = setInterval(() => {
    void processNext();
  }, intervalMs);

  console.log(`[safety] queue started (interval=${intervalMs}ms, max size=${maxQueueSize})`);
}

export function stopSafetyQueue(): void {
  if (timer) clearInterval(timer);
}
