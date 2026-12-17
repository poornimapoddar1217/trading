import type { Candle } from "./signalTypes";

const NaNs = (n: number) => Array<number>(n).fill(NaN);

export function ema(v: number[], n: number): number[] {
  const out = NaNs(v.length);
  if (v.length < n) return out;
  let prev = v.slice(0, n).reduce((a, b) => a + b, 0) / n;
  out[n - 1] = prev;
  const k = 2 / (n + 1);
  for (let i = n; i < v.length; i++) {
    prev = v[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder RSI */
export function rsi(close: number[], n = 14): number[] {
  const out = NaNs(close.length);
  if (close.length <= n) return out;
  let g = 0, l = 0;
  for (let i = 1; i <= n; i++) {
    const d = close[i] - close[i - 1];
    if (d >= 0) g += d; else l -= d;
  }
  g /= n; l /= n;
  out[n] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  for (let i = n + 1; i < close.length; i++) {
    const d = close[i] - close[i - 1];
    g = (g * (n - 1) + Math.max(d, 0)) / n;
    l = (l * (n - 1) + Math.max(-d, 0)) / n;
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

/** Wilder ATR */
export function atr(c: Candle[], n = 14): number[] {
  const out = NaNs(c.length);
  if (c.length <= n) return out;
  const tr = c.map((x, i) =>
    i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c)));
  let prev = tr.slice(1, n + 1).reduce((a, b) => a + b, 0) / n;
  out[n] = prev;
  for (let i = n + 1; i < c.length; i++) {
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

export function macd(close: number[], fast = 12, slow = 26, sig = 9) {
  const ef = ema(close, fast), es = ema(close, slow);
  const line = close.map((_, i) => (isNaN(ef[i]) || isNaN(es[i]) ? NaN : ef[i] - es[i]));
  const start = line.findIndex((x) => !isNaN(x));
  const signal = NaNs(close.length);
  if (start >= 0) {
    const s = ema(line.slice(start), sig);
    s.forEach((x, i) => (signal[start + i] = x));
  }
  const hist = line.map((x, i) => (isNaN(x) || isNaN(signal[i]) ? NaN : x - signal[i]));
  return { line, signal, hist };
}

/** Session VWAP (resets each UTC day). Returns null if candles are not intraday or have no volume. */
export function vwap(c: Candle[]): number[] | null {
  if (c.length < 3) return null;
  const gaps = c.slice(1).map((x, i) => x.t - c[i].t).sort((a, b) => a - b);
  const med = gaps[gaps.length >> 1];
  if (med >= 20 * 3_600_000) return null;
  if (!c.some((x) => x.v > 0)) return null;
  const out = NaNs(c.length);
  let day = "", pv = 0, vv = 0;
  c.forEach((x, i) => {
    const d = new Date(x.t).toISOString().slice(0, 10);
    if (d !== day) { day = d; pv = 0; vv = 0; }
    const tp = (x.h + x.l + x.c) / 3;
    pv += tp * x.v; vv += x.v;
    out[i] = vv ? pv / vv : NaN;
  });
  return out;
}

export function swings(c: Candle[], k = 3) {
  const highs: { i: number; price: number }[] = [];
  const lows: { i: number; price: number }[] = [];
  for (let i = k; i < c.length - k; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= k; j++) {
      if (!(c[i].h > c[i - j].h && c[i].h >= c[i + j].h)) hi = false;
      if (!(c[i].l < c[i - j].l && c[i].l <= c[i + j].l)) lo = false;
    }
    if (hi) highs.push({ i, price: c[i].h });
    if (lo) lows.push({ i, price: c[i].l });
  }
  return { highs, lows };
}
