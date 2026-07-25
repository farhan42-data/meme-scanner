let rpcUrl: string | null = null;
let apiKey: string | null = null;

export function configureHelius(key: string): void {
  apiKey = key;
  rpcUrl = `https://mainnet.helius-rpc.com/?api-key=${key}`;
}

export function isHeliusConfigured(): boolean {
  return rpcUrl !== null;
}

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  if (!rpcUrl) throw new Error("Helius not configured — missing HELIUS_API_KEY");

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });

  if (!res.ok) {
    throw new Error(`Helius RPC HTTP ${res.status}: ${await res.text()}`);
  }

  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) {
    throw new Error(`Helius RPC error: ${json.error.message}`);
  }
  return json.result as T;
}

interface ParsedMintInfo {
  mintAuthority: string | null;
  freezeAuthority: string | null;
  supply: string;
  decimals: number;
}

interface GetAccountInfoResult {
  value: {
    data: {
      parsed: {
        info: ParsedMintInfo;
      };
    };
  } | null;
}

export async function getMintInfo(mintAddress: string): Promise<ParsedMintInfo | null> {
  const result = await rpcCall<GetAccountInfoResult>("getAccountInfo", [
    mintAddress,
    { encoding: "jsonParsed" },
  ]);
  return result.value?.data?.parsed?.info ?? null;
}

interface TokenAccountBalance {
  address: string;
  amount: string;
  decimals: number;
  uiAmount: number | null;
}

interface GetTokenLargestAccountsResult {
  value: TokenAccountBalance[];
}

export async function getTopHolders(mintAddress: string): Promise<TokenAccountBalance[]> {
  const result = await rpcCall<GetTokenLargestAccountsResult>("getTokenLargestAccounts", [
    mintAddress,
  ]);
  return result.value ?? [];
}

export interface ParsedTokenTransfer {
  fromUserAccount: string;
  toUserAccount: string;
  tokenAmount: number;
  mint: string;
}

export interface ParsedNativeTransfer {
  fromUserAccount: string;
  toUserAccount: string;
  amount: number;
}

export interface ParsedAccountData {
  account: string;
  nativeBalanceChange: number;
}

export interface ParsedTransaction {
  type: string;
  source: string;
  signature: string;
  feePayer: string;
  timestamp: number;
  tokenTransfers: ParsedTokenTransfer[];
  nativeTransfers: ParsedNativeTransfer[];
  accountData: ParsedAccountData[];
}

// Fetches parsed transaction history for an address (here, a pump.fun
// bonding-curve account) newest-first. `until` limits results to signatures
// after the given one, for cheap incremental polling.
export async function getParsedTransactions(
  address: string,
  options: { until?: string; limit?: number } = {}
): Promise<ParsedTransaction[]> {
  if (!apiKey) throw new Error("Helius not configured — missing HELIUS_API_KEY");

  const params = new URLSearchParams({ "api-key": apiKey, limit: String(options.limit ?? 20) });
  if (options.until) params.set("until", options.until);

  const url = `https://api.helius.xyz/v0/addresses/${address}/transactions?${params}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Helius transactions HTTP ${res.status}: ${await res.text()}`);
  }
  return (await res.json()) as ParsedTransaction[];
}
