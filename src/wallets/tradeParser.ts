import type { ParsedTransaction } from "../safety/heliusClient.js";
import type { WalletTradeRecord } from "../db/db.js";

const LAMPORTS_PER_SOL = 1_000_000_000;

// Determines buy/sell for our tracked mint relative to the transaction's fee
// payer (the trader), from token transfer direction. The SOL amount is read
// from the trader's own accountData.nativeBalanceChange rather than
// individual nativeTransfers — the SOL leg of a swap often isn't a single
// discrete transfer to/from the trader (fees get split across several
// accounts), but the trader's net balance change captures it directly.
export function parseTrade(tx: ParsedTransaction, mintAddress: string): WalletTradeRecord | null {
  if (tx.type !== "SWAP") return null;

  const trader = tx.feePayer;
  let tokensIn = 0;
  let tokensOut = 0;
  for (const t of tx.tokenTransfers) {
    if (t.mint !== mintAddress) continue;
    if (t.toUserAccount === trader) tokensIn += t.tokenAmount;
    if (t.fromUserAccount === trader) tokensOut += t.tokenAmount;
  }

  const netTokens = tokensIn - tokensOut;
  if (netTokens === 0) return null;
  const side: "buy" | "sell" = netTokens > 0 ? "buy" : "sell";

  const traderAccount = tx.accountData.find((a) => a.account === trader);
  const solAmount = traderAccount ? Math.abs(traderAccount.nativeBalanceChange) / LAMPORTS_PER_SOL : null;

  return {
    signature: tx.signature,
    mint_address: mintAddress,
    wallet_address: trader,
    side,
    token_amount: Math.abs(netTokens),
    sol_amount: solAmount,
    traded_at: tx.timestamp * 1000,
  };
}
