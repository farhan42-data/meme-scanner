import WebSocket from "ws";

export type RawTokenMessage = Record<string, unknown>;

interface PumpPortalClientOptions {
  url: string;
  onMessage: (msg: RawTokenMessage) => void;
}

const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

export function startPumpPortalClient(opts: PumpPortalClientOptions): void {
  let backoff = INITIAL_BACKOFF_MS;

  const connect = () => {
    const ws = new WebSocket(opts.url);

    ws.on("open", () => {
      console.log(`[pumpportal] connected to ${opts.url}`);
      backoff = INITIAL_BACKOFF_MS;
      ws.send(JSON.stringify({ method: "subscribeNewToken" }));
    });

    ws.on("message", (data) => {
      let parsed: RawTokenMessage;
      try {
        parsed = JSON.parse(data.toString());
      } catch (err) {
        console.warn("[pumpportal] failed to parse message:", err);
        return;
      }
      opts.onMessage(parsed);
    });

    ws.on("close", (code) => {
      console.warn(`[pumpportal] connection closed (code ${code}), reconnecting in ${backoff}ms`);
      scheduleReconnect();
    });

    ws.on("error", (err) => {
      console.error("[pumpportal] websocket error:", err.message);
      ws.close();
    });
  };

  const scheduleReconnect = () => {
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
  };

  connect();
}
