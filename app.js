const TIMEFRAMES = {
  "1m": "candle1m",
  "3m": "candle3m",
  "5m": "candle5m",
  "15m": "candle15m",
  "30m": "candle30m",
  "1H": "candle1H",
  "4H": "candle4H",
  "1D": "candle1D"
};

const SCRIPT_VERSION = "2026-05-19-basic-signal";
const CONFIG_SCHEMA = "bitget-live-indicator-lab.config.v1";
const DEFAULT_PARAMS = { fast: 9, slow: 21, rsi: 14, atr: 14 };

const DEFAULT_SCRIPT = `const fast = helpers.ema(candles, params.fast ?? 9);
const slow = helpers.ema(candles, params.slow ?? 21);
const rsi = helpers.rsi(candles, params.rsi ?? 14);
const crossUp = helpers.crossOver(fast, slow);
const crossDown = helpers.crossUnder(fast, slow);
const markers = candles.flatMap((c, i) => {
  if (crossUp[i]) return [{ time: c.time, position: "belowBar", color: "#2dd4bf", shape: "arrowUp", text: "BUY" }];
  if (crossDown[i]) return [{ time: c.time, position: "aboveBar", color: "#ef6461", shape: "arrowDown", text: "SELL" }];
  return [];
});
let lastSignalIndex = -1;
for (let i = candles.length - 1; i >= 0; i -= 1) {
  if (crossUp[i] || crossDown[i]) {
    lastSignalIndex = i;
    break;
  }
}
const side = lastSignalIndex === -1 ? "WAIT" : crossUp[lastSignalIndex] ? "BUY" : "SELL";
const live = lastSignalIndex === candles.length - 1;

return {
  signal: {
    side,
    confidence: side === "WAIT" ? 0 : live ? 50 : 70,
    reasons: side === "WAIT"
      ? ["Belum ada EMA cross"]
      : [
          "EMA Fast / EMA Slow cross",
          live ? "Candle aktif: sinyal bisa berubah" : "Candle closed: lebih stabil",
          "RSI ditampilkan sebagai filter bantu"
        ]
  },
  lines: [
    { pane: "price", name: "EMA Fast", color: "#2dd4bf", values: fast },
    { pane: "price", name: "EMA Slow", color: "#e5b567", values: slow },
    { pane: "oscillator", name: "RSI", color: "#9f86ff", values: rsi },
    { pane: "oscillator", name: "RSI 70", color: "#ef6461", values: candles.map(() => 70), style: "dashed" },
    { pane: "oscillator", name: "RSI 30", color: "#72d57b", values: candles.map(() => 30), style: "dashed" }
  ],
  markers
};`;

const storage = {
  get(key, fallback) {
    return localStorage.getItem(key) ?? fallback;
  },
  set(key, value) {
    localStorage.setItem(key, value);
  }
};

const el = {
  form: document.querySelector("#marketForm"),
  market: document.querySelector("#market"),
  symbol: document.querySelector("#symbol"),
  timeframe: document.querySelector("#timeframe"),
  lastPrice: document.querySelector("#lastPrice"),
  candleTime: document.querySelector("#candleTime"),
  volume: document.querySelector("#volume"),
  status: document.querySelector("#status"),
  priceChart: document.querySelector("#priceChart"),
  oscChart: document.querySelector("#oscChart"),
  script: document.querySelector("#scriptEditor"),
  params: document.querySelector("#params"),
  runScript: document.querySelector("#runScript"),
  exportConfig: document.querySelector("#exportConfig"),
  importConfig: document.querySelector("#importConfig"),
  importFile: document.querySelector("#importFile"),
  saveScript: document.querySelector("#saveScript"),
  resetScript: document.querySelector("#resetScript"),
  scriptState: document.querySelector("#scriptState"),
  signalPanel: document.querySelector("#signalPanel"),
  legend: document.querySelector("#legend")
};

const state = {
  candles: [],
  ws: null,
  pingTimer: null,
  indicatorSeries: [],
  indicatorLines: [],
  pendingRender: false
};

let priceChart;
let oscChart;
let candleSeries;
let volumeSeries;

function init() {
  const savedScript = storage.get("script", "");
  const savedVersion = storage.get("scriptVersion", "");
  const upgradeDefault = !savedScript
    || savedVersion !== SCRIPT_VERSION;

  el.market.value = storage.get("market", "USDT-FUTURES");
  el.symbol.value = storage.get("symbol", "BTCUSDT");
  el.timeframe.value = storage.get("timeframe", "1m");
  el.params.value = upgradeDefault ? JSON.stringify(DEFAULT_PARAMS) : storage.get("params", JSON.stringify(DEFAULT_PARAMS));
  el.script.value = upgradeDefault ? DEFAULT_SCRIPT : savedScript;

  createCharts();
  bindEvents();
  window.lucide?.createIcons();
  connect();
}

function createCharts() {
  const options = {
    layout: { background: { color: "#0f0f0e" }, textColor: "#a9a197" },
    grid: { vertLines: { color: "#25231f" }, horzLines: { color: "#25231f" } },
    rightPriceScale: { borderColor: "#34322e" },
    timeScale: { borderColor: "#34322e", timeVisible: true, secondsVisible: false },
    crosshair: { mode: LightweightCharts.CrosshairMode.Normal }
  };

  priceChart = LightweightCharts.createChart(el.priceChart, options);
  oscChart = LightweightCharts.createChart(el.oscChart, {
    ...options,
    rightPriceScale: { borderColor: "#34322e", scaleMargins: { top: 0.12, bottom: 0.12 } }
  });

  candleSeries = priceChart.addCandlestickSeries({
    upColor: "#2dd4bf",
    wickUpColor: "#2dd4bf",
    borderUpColor: "#2dd4bf",
    downColor: "#ef6461",
    wickDownColor: "#ef6461",
    borderDownColor: "#ef6461"
  });
  volumeSeries = priceChart.addHistogramSeries({
    priceFormat: { type: "volume" },
    priceScaleId: "",
    scaleMargins: { top: 0.82, bottom: 0 }
  });

  new ResizeObserver(resizeCharts).observe(document.body);
  resizeCharts();
  priceChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
    if (range) oscChart.timeScale().setVisibleLogicalRange(range);
  });
}

function resizeCharts() {
  priceChart?.applyOptions({
    width: el.priceChart.clientWidth,
    height: el.priceChart.clientHeight
  });
  oscChart?.applyOptions({
    width: el.oscChart.clientWidth,
    height: el.oscChart.clientHeight
  });
}

function bindEvents() {
  el.form.addEventListener("submit", (event) => {
    event.preventDefault();
    connect();
  });

  el.runScript.addEventListener("click", runIndicators);
  el.exportConfig.addEventListener("click", exportIndicatorConfig);
  el.importConfig.addEventListener("click", () => el.importFile.click());
  el.importFile.addEventListener("change", importIndicatorConfig);
  el.saveScript.addEventListener("click", () => {
    saveSettings();
    setScriptState("Saved", "ok");
  });
  el.resetScript.addEventListener("click", () => {
    el.script.value = DEFAULT_SCRIPT;
    el.params.value = JSON.stringify(DEFAULT_PARAMS);
    saveSettings();
    runIndicators();
  });
}

function saveSettings() {
  storage.set("market", el.market.value);
  storage.set("symbol", cleanSymbol(el.symbol.value));
  storage.set("timeframe", el.timeframe.value);
  storage.set("params", el.params.value);
  storage.set("script", el.script.value);
  storage.set("scriptVersion", SCRIPT_VERSION);
}

function getConfigPayload() {
  return {
    schema: CONFIG_SCHEMA,
    exportedAt: new Date().toISOString(),
    market: el.market.value,
    symbol: cleanSymbol(el.symbol.value),
    timeframe: el.timeframe.value,
    params: parseParamsForExport(),
    script: el.script.value
  };
}

function parseParamsForExport() {
  try {
    return JSON.parse(el.params.value || "{}");
  } catch {
    return el.params.value || "{}";
  }
}

function exportIndicatorConfig() {
  saveSettings();
  const payload = getConfigPayload();
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");

  anchor.href = url;
  anchor.download = `indicator-${payload.symbol}-${payload.timeframe}-${stamp}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
  setScriptState("Exported", "ok");
}

async function importIndicatorConfig(event) {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  if (file.size > 250_000) {
    setScriptState("Config too large", "bad");
    return;
  }

  try {
    const config = JSON.parse(await file.text());
    applyImportedConfig(config);
    saveSettings();
    setScriptState("Imported", "ok");
    connect();
  } catch (error) {
    setScriptState(error.message || "Import failed", "bad");
  }
}

function applyImportedConfig(config) {
  if (!config || typeof config !== "object") throw new Error("Config invalid");
  if (typeof config.script !== "string" || !config.script.trim()) throw new Error("Script missing");

  if (typeof config.market === "string" && ["USDT-FUTURES", "SPOT"].includes(config.market)) {
    el.market.value = config.market;
  }
  if (typeof config.symbol === "string") {
    el.symbol.value = cleanSymbol(config.symbol);
  }
  if (typeof config.timeframe === "string" && TIMEFRAMES[config.timeframe]) {
    el.timeframe.value = config.timeframe;
  }

  if (typeof config.params === "string") {
    JSON.parse(config.params || "{}");
    el.params.value = config.params;
  } else if (config.params && typeof config.params === "object") {
    el.params.value = JSON.stringify(config.params);
  } else {
    el.params.value = "{}";
  }

  el.script.value = config.script;
}

async function connect() {
  saveSettings();
  teardownSocket();
  setStatus("Loading", "");

  const market = el.market.value;
  const symbol = cleanSymbol(el.symbol.value);
  const timeframe = el.timeframe.value;
  el.symbol.value = symbol;

  try {
    const res = await fetch(`/api/candles?market=${market}&symbol=${symbol}&timeframe=${timeframe}&limit=500`);
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || "History load failed");

    state.candles = compactCandles(json.candles || []);
    candleSeries.setData(state.candles.map(toCandlePoint));
    volumeSeries.setData(state.candles.map(toVolumePoint));
    priceChart.timeScale().fitContent();
    oscChart.timeScale().fitContent();
    updateTicker();
    runIndicators();
    openSocket(market, symbol, timeframe);
  } catch (error) {
    setStatus(error.message, "error");
    setScriptState("No data", "bad");
  }
}

function openSocket(market, symbol, timeframe) {
  const channel = TIMEFRAMES[timeframe] || "candle1m";
  const ws = new WebSocket("wss://ws.bitget.com/v2/ws/public");
  state.ws = ws;

  ws.addEventListener("open", () => {
    ws.send(JSON.stringify({
      op: "subscribe",
      args: [{ instType: market, channel, instId: symbol }]
    }));
    state.pingTimer = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, 25000);
  });

  ws.addEventListener("message", (event) => {
    if (event.data === "pong") return;

    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }

    if (payload.event === "subscribe") {
      setStatus("Live", "live");
      return;
    }

    if (payload.event === "error") {
      setStatus(payload.msg || "WS error", "error");
      return;
    }

    if (Array.isArray(payload.data)) {
      payload.data.map(normalizeSocketCandle).filter(Boolean).forEach(mergeCandle);
      updateTicker();
      scheduleIndicatorRender();
    }
  });

  ws.addEventListener("close", () => {
    setStatus("Disconnected", "");
  });

  ws.addEventListener("error", () => {
    setStatus("WS error", "error");
  });
}

function teardownSocket() {
  if (state.pingTimer) window.clearInterval(state.pingTimer);
  state.pingTimer = null;

  if (state.ws) {
    state.ws.close();
    state.ws = null;
  }
}

function normalizeSocketCandle(row) {
  if (!Array.isArray(row)) return null;
  const candle = {
    time: Math.floor(Number(row[0]) / 1000),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5] || 0),
    turnover: Number(row[6] || row[7] || 0)
  };
  return Number.isFinite(candle.time) && Number.isFinite(candle.close) ? candle : null;
}

function compactCandles(candles) {
  const map = new Map();
  candles.forEach((c) => map.set(c.time, c));
  return [...map.values()].sort((a, b) => a.time - b.time).slice(-1000);
}

function mergeCandle(candle) {
  const last = state.candles.at(-1);
  let refreshAll = false;

  if (last?.time === candle.time) {
    state.candles[state.candles.length - 1] = candle;
  } else if (!last || candle.time > last.time) {
    state.candles.push(candle);
    if (state.candles.length > 1000) state.candles.shift();
  } else {
    state.candles = compactCandles([...state.candles, candle]);
    refreshAll = true;
  }

  if (refreshAll) {
    candleSeries.setData(state.candles.map(toCandlePoint));
    volumeSeries.setData(state.candles.map(toVolumePoint));
    return;
  }

  candleSeries.update(toCandlePoint(candle));
  volumeSeries.update(toVolumePoint(candle));
}

function runIndicators() {
  clearIndicators();
  saveSettings();

  let params;
  try {
    params = JSON.parse(el.params.value || "{}");
  } catch {
    setScriptState("Params JSON invalid", "bad");
    return;
  }

  try {
    const fn = new Function("candles", "helpers", "params", `"use strict";\n${el.script.value}`);
    const output = fn([...state.candles], helpers, params);
    const lines = Array.isArray(output) ? output : output?.lines || [];
    const markers = Array.isArray(output?.markers) ? output.markers : [];

    lines.forEach(addIndicatorLine);
    candleSeries.setMarkers(markers.slice(-200));
    renderSignal(output?.signal);
    renderLegend(lines);
    setScriptState(`${lines.length} lines`, "ok");
  } catch (error) {
    setScriptState(error.message, "bad");
  }
}

function scheduleIndicatorRender() {
  if (state.pendingRender) return;
  state.pendingRender = true;
  requestAnimationFrame(() => {
    state.pendingRender = false;
    runIndicators();
  });
}

function addIndicatorLine(line) {
  const pane = line.pane === "oscillator" ? oscChart : priceChart;
  const series = pane.addLineSeries({
    color: line.color || "#9f86ff",
    lineWidth: line.width || 2,
    lineStyle: line.style === "dashed"
      ? LightweightCharts.LineStyle.Dashed
      : LightweightCharts.LineStyle.Solid,
    priceLineVisible: false,
    lastValueVisible: line.showLast !== false,
    title: line.name || "Custom"
  });

  const values = Array.isArray(line.values) ? line.values : [];
  series.setData(values
    .map((value, index) => ({ time: state.candles[index]?.time, value }))
    .filter((point) => point.time && Number.isFinite(point.value)));

  state.indicatorSeries.push(series);
  state.indicatorLines.push(line);
}

function clearIndicators() {
  state.indicatorSeries.forEach((series) => {
    try {
      priceChart.removeSeries(series);
    } catch {
      try {
        oscChart.removeSeries(series);
      } catch {}
    }
  });
  state.indicatorSeries = [];
  state.indicatorLines = [];
  candleSeries.setMarkers([]);
  el.legend.replaceChildren();
  renderSignal(null);
}

function renderSignal(signal) {
  const side = signal?.side || "WAIT";
  const confidence = Number.isFinite(signal?.confidence) && signal.confidence > 0 ? ` ${signal.confidence}%` : "";
  const reasons = Array.isArray(signal?.reasons) ? signal.reasons.slice(0, 5) : ["Script belum mengirim signal"];

  const title = document.createElement("strong");
  title.textContent = `${side}${confidence}`;

  const summary = document.createElement("span");
  summary.textContent = side === "BUY"
    ? "Bias naik dari indikator aktif."
    : side === "SELL"
      ? "Bias turun dari indikator aktif."
      : "Belum ada sinyal aktif.";

  const list = document.createElement("ul");
  reasons.forEach((reason) => {
    const item = document.createElement("li");
    item.textContent = reason;
    list.append(item);
  });

  el.signalPanel.className = `signal-panel ${side.toLowerCase()}`;
  el.signalPanel.replaceChildren(title, summary, list);
}

function renderLegend(lines) {
  el.legend.replaceChildren(...lines.map((line) => {
    const item = document.createElement("div");
    item.className = "legend-item";

    const name = document.createElement("div");
    name.textContent = line.name || "Custom";

    const swatch = document.createElement("span");
    swatch.style.background = line.color || "#9f86ff";

    item.append(name, swatch);
    return item;
  }));
}

function updateTicker() {
  const last = state.candles.at(-1);
  if (!last) return;

  el.lastPrice.textContent = formatPrice(last.close);
  el.candleTime.textContent = new Date(last.time * 1000).toLocaleString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    day: "2-digit",
    month: "short"
  });
  el.volume.textContent = compact(last.volume);
}

function toCandlePoint(candle) {
  return {
    time: candle.time,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close
  };
}

function toVolumePoint(candle) {
  return {
    time: candle.time,
    value: candle.volume,
    color: candle.close >= candle.open ? "rgba(45, 212, 191, 0.32)" : "rgba(239, 100, 97, 0.32)"
  };
}

function setStatus(text, kind) {
  el.status.className = `status ${kind || ""}`.trim();
  el.status.lastChild.textContent = ` ${text}`;
}

function setScriptState(text, kind) {
  el.scriptState.textContent = text;
  el.scriptState.className = kind || "";
}

function cleanSymbol(value) {
  return (value || "BTCUSDT").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 24) || "BTCUSDT";
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return "-";
  return value >= 100
    ? value.toLocaleString("en-US", { maximumFractionDigits: 2 })
    : value.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

function compact(value) {
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(value || 0);
}

const helpers = {
  source(candles, field = "close") {
    return candles.map((c) => Number(c[field]));
  },

  sma(candles, field = "close", length = 14) {
    if (typeof field === "number") {
      length = field;
      field = "close";
    }
    const values = Array.isArray(candles[0]) || typeof candles[0] === "number" ? candles : helpers.source(candles, field);
    const out = Array(values.length).fill(null);
    let sum = 0;
    for (let i = 0; i < values.length; i += 1) {
      sum += values[i];
      if (i >= length) sum -= values[i - length];
      if (i >= length - 1) out[i] = sum / length;
    }
    return out;
  },

  ema(candles, field = "close", length = 14) {
    if (typeof field === "number") {
      length = field;
      field = "close";
    }
    const values = Array.isArray(candles[0]) || typeof candles[0] === "number" ? candles : helpers.source(candles, field);
    const out = Array(values.length).fill(null);
    const k = 2 / (length + 1);
    let ema = null;

    for (let i = 0; i < values.length; i += 1) {
      const value = values[i];
      if (!Number.isFinite(value)) continue;
      ema = ema === null ? value : value * k + ema * (1 - k);
      if (i >= length - 1) out[i] = ema;
    }

    return out;
  },

  rsi(candles, length = 14) {
    const closes = helpers.source(candles, "close");
    const out = Array(closes.length).fill(null);
    let avgGain = 0;
    let avgLoss = 0;

    for (let i = 1; i < closes.length; i += 1) {
      const change = closes[i] - closes[i - 1];
      const gain = Math.max(change, 0);
      const loss = Math.max(-change, 0);

      if (i <= length) {
        avgGain += gain;
        avgLoss += loss;
        if (i === length) {
          avgGain /= length;
          avgLoss /= length;
        }
      } else {
        avgGain = (avgGain * (length - 1) + gain) / length;
        avgLoss = (avgLoss * (length - 1) + loss) / length;
      }

      if (i >= length) {
        out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
      }
    }

    return out;
  },

  atr(candles, length = 14) {
    const tr = candles.map((c, i) => {
      const prev = candles[i - 1]?.close ?? c.close;
      return Math.max(c.high - c.low, Math.abs(c.high - prev), Math.abs(c.low - prev));
    });
    return helpers.ema(tr, length);
  },

  crossOver(a, b) {
    return a.map((value, i) => i > 0 && Number.isFinite(value) && Number.isFinite(b[i]) && a[i - 1] <= b[i - 1] && value > b[i]);
  },

  crossUnder(a, b) {
    return a.map((value, i) => i > 0 && Number.isFinite(value) && Number.isFinite(b[i]) && a[i - 1] >= b[i - 1] && value < b[i]);
  },

  highest(candles, field = "high", length = 14) {
    if (typeof field === "number") {
      length = field;
      field = "high";
    }
    const values = helpers.source(candles, field);
    return values.map((_, i) => i >= length - 1 ? Math.max(...values.slice(i - length + 1, i + 1)) : null);
  },

  lowest(candles, field = "low", length = 14) {
    if (typeof field === "number") {
      length = field;
      field = "low";
    }
    const values = helpers.source(candles, field);
    return values.map((_, i) => i >= length - 1 ? Math.min(...values.slice(i - length + 1, i + 1)) : null);
  }
};

document.addEventListener("DOMContentLoaded", init);
