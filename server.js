import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const port = Number(process.env.PORT || 4173);

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

const timeframes = {
  "1m": { spot: "1min", mix: "1m" },
  "3m": { spot: "3min", mix: "3m" },
  "5m": { spot: "5min", mix: "5m" },
  "15m": { spot: "15min", mix: "15m" },
  "30m": { spot: "30min", mix: "30m" },
  "1H": { spot: "1h", mix: "1H" },
  "4H": { spot: "4h", mix: "4H" },
  "1D": { spot: "1day", mix: "1D" }
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, {
    "content-type": type,
    "cache-control": "no-store",
    "access-control-allow-origin": "*"
  });
  res.end(body);
}

function cleanSymbol(value = "BTCUSDT") {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 24) || "BTCUSDT";
}

function normalizeCandle(row) {
  if (Array.isArray(row)) {
    return {
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5] || 0),
      turnover: Number(row[6] || row[7] || 0)
    };
  }

  return {
    time: Math.floor(Number(row.start) / 1000),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    volume: Number(row.volume || 0),
    turnover: Number(row.turnover || 0)
  };
}

async function handleCandles(req, res) {
  const query = new URL(req.url, `http://${req.headers.host}`).searchParams;
  const market = query.get("market") === "SPOT" ? "SPOT" : "USDT-FUTURES";
  const symbol = cleanSymbol(query.get("symbol"));
  const timeframe = timeframes[query.get("timeframe") || "1m"] ? query.get("timeframe") || "1m" : "1m";
  const limit = Math.max(50, Math.min(Number(query.get("limit") || 400), 1000));

  const params = new URLSearchParams({ symbol, limit: String(limit) });
  let endpoint;

  if (market === "SPOT") {
    params.set("granularity", timeframes[timeframe].spot);
    endpoint = `https://api.bitget.com/api/v2/spot/market/candles?${params}`;
  } else {
    params.set("granularity", timeframes[timeframe].mix);
    params.set("productType", "usdt-futures");
    endpoint = `https://api.bitget.com/api/v2/mix/market/candles?${params}`;
  }

  try {
    const upstream = await fetch(endpoint, {
      headers: { "accept": "application/json", "user-agent": "codex-live-indicator-lab" }
    });
    const json = await upstream.json();

    if (!upstream.ok || json.code !== "00000") {
      send(res, 502, JSON.stringify({ error: "Bitget API error", detail: json }));
      return;
    }

    const candles = (json.data || [])
      .map(normalizeCandle)
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close))
      .sort((a, b) => a.time - b.time);

    send(res, 200, JSON.stringify({ market, symbol, timeframe, candles }));
  } catch (error) {
    send(res, 502, JSON.stringify({ error: "Cannot reach Bitget", detail: error.message }));
  }
}

async function handleStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const requestPath = decodeURIComponent(url.pathname);
  const safePath = requestPath === "/" || requestPath === ""
    ? "index.html"
    : normalize(requestPath).replace(/^[/\\]+/, "").replace(/^(\.\.[/\\])+/, "");
  const filePath = join(root, safePath);

  if (!filePath.startsWith(root)) {
    send(res, 403, "Forbidden", "text/plain; charset=utf-8");
    return;
  }

  try {
    const body = await readFile(filePath);
    send(res, 200, body, mime[extname(filePath)] || "application/octet-stream");
  } catch {
    send(res, 404, "Not found", "text/plain; charset=utf-8");
  }
}

createServer((req, res) => {
  if (req.url?.startsWith("/api/candles")) {
    void handleCandles(req, res);
    return;
  }

  void handleStatic(req, res);
}).listen(port, () => {
  console.log(`Live indicator app: http://localhost:${port}`);
});
