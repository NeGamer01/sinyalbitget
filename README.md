# Bitget Live Indicator Lab

App lokal untuk chart crypto realtime Bitget dengan custom indicator berbasis JavaScript.

## Jalankan

```bash
npm start
```

Buka:

```text
http://localhost:4173
```

## Custom Indicator

Editor menerima body function dengan variabel:

- `candles`: array candle `{ time, open, high, low, close, volume }`
- `helpers`: `sma`, `ema`, `rsi`, `atr`, `crossOver`, `crossUnder`, `highest`, `lowest`
- `params`: JSON dari field Params

Return format:

```js
return {
  lines: [
    { pane: "price", name: "EMA 20", color: "#2dd4bf", values: helpers.ema(candles, 20) },
    { pane: "oscillator", name: "RSI", color: "#9f86ff", values: helpers.rsi(candles, 14) }
  ],
  markers: [
    { time: candles.at(-1).time, position: "belowBar", color: "#2dd4bf", shape: "arrowUp", text: "BUY" }
  ]
};
```

Custom JS berjalan lokal di browser. Jangan paste script dari sumber tidak tepercaya.

## Export / Import

Gunakan tombol download/upload di panel Indicator untuk menyimpan atau memuat konfigurasi lokal `.json`.

Isi file:

- `market`, `symbol`, `timeframe`
- `params`
- `script`
# sinyalbitget
