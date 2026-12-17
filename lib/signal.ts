/**
 * Rule engine for the trading analyst spec. Everything that decides a trade is plain code:
 * regime, confluences, stop, risk:reward, position size and the NO-TRADE checklist.
 * It never places orders and never invents data: bad or missing data returns WAIT.
 */
import { atr, ema, macd, rsi, swings, vwap } from "./indicators";
import type { Candle, Check, Regime, SignalInput, SignalOutput, SignalResult } from "./signalTypes";

export const MIN_HTF = 210; // EMA200 needs history
export const MIN_LTF = 80;
// Candles handed to the engine. Live analysis and the backtest use the same window so their indicators agree.
export const HTF_BARS = 400;
export const LTF_BARS = 260;

const median = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const dp = (p: number) => (p >= 100 ? 2 : p >= 1 ? 4 : 6);
const rnd = (n: number, d: number) => Number(n.toFixed(d));

export function validate(c: Candle[], label: string, min: number): string[] {
  const e: string[] = [];
  if (c.length < min) e.push(`${label}: need at least ${min} candles, got ${c.length}`);
  for (let i = 0; i < c.length; i++) {
    const x = c[i];
    if ([x.t, x.o, x.h, x.l, x.c, x.v].some((n) => typeof n !== "number" || !isFinite(n)))
      { e.push(`${label}: non-numeric value at candle ${i}`); break; }
    if (x.o <= 0 || x.h <= 0 || x.l <= 0 || x.c <= 0 || x.v < 0)
      { e.push(`${label}: non-positive price or negative volume at candle ${i}`); break; }
    if (x.h < Math.max(x.o, x.c, x.l) - 1e-9 || x.l > Math.min(x.o, x.c, x.h) + 1e-9)
      { e.push(`${label}: high/low inconsistent with open/close at candle ${i}`); break; }
    if (i > 0 && x.t <= c[i - 1].t) { e.push(`${label}: timestamps not strictly increasing at candle ${i}`); break; }
  }
  return e;
}

function emptyOutput(inp: SignalInput, regime: Regime, reasoning: string, warnings: string[], conf: string[] = []): SignalOutput {
  return {
    symbol: inp.symbol, market_regime: regime, action: "WAIT", entry: 0, stop_loss: 0, targets: [0, 0],
    risk_reward: 0, position_size: 0, risk_amount: 0, confidence: 0, confluences: conf,
    reasoning, invalidation: "No position proposed. Re-evaluate on the next closed candle.", warnings,
  };
}

export function analyzeSetup(inp: SignalInput): SignalResult {
  const checks: Check[] = [];
  const warnings: string[] = [];
  const add = (rule: string, pass: boolean, detail: string) => checks.push({ rule, pass, detail });
  const a = inp.account;

  // ---- 0. Data integrity: missing/inconsistent data => WAIT, no guessing
  const errs = [...validate(inp.htf, "Higher timeframe", MIN_HTF), ...validate(inp.ltf, "Entry timeframe", MIN_LTF)];
  if (!(a.capital > 0) || !(a.riskPct > 0)) errs.push("Account capital and risk per trade must be positive");
  add("Data complete and consistent", errs.length === 0, errs.length ? errs.join("; ") : "OK");
  if (errs.length)
    return { output: emptyOutput(inp, "UNKNOWN", "Data is missing or inconsistent, so no analysis is possible.", errs), checklist: checks, snapshot: {}, reviewedBy: "rules" };

  // ---- 1. Market regime (higher timeframe first)
  const hc = inp.htf.map((x) => x.c);
  const h20 = ema(hc, 20), h50 = ema(hc, 50), h200 = ema(hc, 200), hAtr = atr(inp.htf);
  const H = hc.length - 1;
  const atrPct = hAtr.map((v, i) => v / hc[i]).filter((v) => !isNaN(v));
  const volRatio = atrPct[atrPct.length - 1] / median(atrPct.slice(-100));
  const up = hc[H] > h50[H] && h50[H] > h200[H] && h50[H] > h50[H - 10];
  const down = hc[H] < h50[H] && h50[H] < h200[H] && h50[H] < h50[H - 10];
  const regime: Regime = volRatio > 1.8 ? "HIGH_VOLATILITY" : up ? "TRENDING_UP" : down ? "TRENDING_DOWN" : "RANGING";
  add("Market regime is clear", regime === "TRENDING_UP" || regime === "TRENDING_DOWN",
    regime === "HIGH_VOLATILITY" ? `HIGH_VOLATILITY (ATR ${volRatio.toFixed(1)}x normal)` : regime);

  // ---- Account and event gates
  const lossLimit = (a.capital * a.dailyLossLimitPct) / 100;
  add("Daily loss limit not reached", a.dailyPnl > -lossLimit, `P&L ${a.dailyPnl} vs limit -${lossLimit.toFixed(0)}`);
  add("Open positions below max", a.openPositions < a.maxOpenPositions, `${a.openPositions} of ${a.maxOpenPositions}`);
  add("Fewer than 3 consecutive losses", a.consecutiveLosses < 3,
    a.consecutiveLosses >= 3 ? "3 losses in a row: stop trading for the day" : `${a.consecutiveLosses} in a row`);
  const dup = (a.openSymbols ?? []).map((s) => s.toUpperCase()).includes(inp.symbol.toUpperCase());
  add("No existing position in this symbol (no averaging down)", !dup, dup ? "Already holding this symbol" : "OK");
  const ev = inp.minutesToEvent;
  add("No major news within 30 minutes", ev == null ? true : ev > 30, ev == null ? "No event info supplied" : `${ev} min to event`);
  if (ev == null) warnings.push("News/event timing not supplied; check the calendar yourself.");
  const maxSp = inp.maxSpreadPct ?? 0.3;
  add("Spread/slippage acceptable", inp.spreadPct == null ? true : inp.spreadPct <= maxSp,
    inp.spreadPct == null ? "Spread not supplied" : `${inp.spreadPct}% vs max ${maxSp}%`);
  if (inp.spreadPct == null) warnings.push("Spread not supplied; check it before entering.");
  if (a.riskPct > 2) warnings.push(`Risk per trade ${a.riskPct}% is high; most risk-first traders stay at 0.5-1%.`);

  // ---- Entry timeframe indicators
  const L = inp.ltf.length - 1, lc = inp.ltf.map((x) => x.c);
  const l20 = ema(lc, 20), l50 = ema(lc, 50), lAtr = atr(inp.ltf), lRsi = rsi(lc), lMacd = macd(lc);
  const vw = vwap(inp.ltf);
  const A = lAtr[L], price = lc[L];
  const vols = inp.ltf.map((x) => x.v);
  const hasVol = vols.slice(-20).some((v) => v > 0);
  const vAvg = avg(vols.slice(L - 20, L));
  add("Volume not unusually low", !hasVol || vols[L] >= 0.5 * vAvg,
    hasVol ? `${(vols[L] / (vAvg || 1)).toFixed(2)}x 20-bar average` : "No volume data");
  if (!hasVol) warnings.push("No volume data; the volume confluence is unavailable.");

  const snapshot = {
    htf: { close: hc[H], ema20: h20[H], ema50: h50[H], ema200: h200[H], atr: hAtr[H], atrVsNormal: Number(volRatio.toFixed(2)) },
    ltf: { close: price, ema20: l20[L], ema50: l50[L], rsi: lRsi[L], macdHist: lMacd.hist[L], atr: A, vwap: vw ? vw[L] : null, volVsAvg: hasVol ? vols[L] / (vAvg || 1) : null },
  };

  const gateFail = checks.some((c) => !c.pass);
  const side = regime === "TRENDING_UP" ? 1 : regime === "TRENDING_DOWN" ? -1 : 0;

  // ---- 2-3. Structure and confluences (only meaningful with a clear trend)
  let confluences: string[] = [];
  let candidate: Partial<SignalOutput> | null = null;
  if (side !== 0) {
    const sw = { l: swings(inp.ltf), h: swings(inp.htf) };
    const supports = [...sw.l.lows, ...sw.h.lows].map((x) => x.price).filter((p) => p < price);
    const resists = [...sw.l.highs, ...sw.h.highs].map((x) => x.price).filter((p) => p > price);
    const level = side > 0 ? (supports.length ? Math.max(...supports) : NaN) : (resists.length ? Math.min(...resists) : NaN);
    const opposing = side > 0 ? (resists.length ? Math.min(...resists) : NaN) : (supports.length ? Math.max(...supports) : NaN);

    const last3 = inp.ltf.slice(-3);
    const near = (p: number) => !isNaN(p) && last3.some((x) => Math.abs((side > 0 ? x.l : x.h) - p) <= 0.5 * A);
    const k = inp.ltf[L], p = inp.ltf[L - 1];
    const body = Math.abs(k.c - k.o), rng = k.h - k.l || 1;
    const lowerW = Math.min(k.o, k.c) - k.l, upperW = k.h - Math.max(k.o, k.c);
    const bullEng = p.c < p.o && k.c > k.o && k.c >= p.o && k.o <= p.c;
    const bearEng = p.c > p.o && k.c < k.o && k.c <= p.o && k.o >= p.c;
    const hammer = lowerW >= 2 * body && lowerW / rng >= 0.55 && k.c > k.o * 0.999;
    const shoot = upperW >= 2 * body && upperW / rng >= 0.55 && k.c < k.o * 1.001;

    if (side * (l20[L] - l50[L]) > 0 && side * (price - l50[L]) > 0) confluences.push("Trend alignment (HTF trend + entry-timeframe EMA20/50 agree)");
    const dynNear = [l20[L], l50[L]].some((e) => last3.some((x) => Math.abs((side > 0 ? x.l : x.h) - e) <= 0.5 * A)) && side * (price - l50[L]) > 0;
    if ((near(level) && side * (price - level) > 0) || dynNear) confluences.push(near(level) ? "Reaction at key support/resistance level" : "Pullback reaction at EMA20/50 zone");
    const rOk = side > 0 ? lRsi[L] >= 40 && lRsi[L] <= 65 && lRsi[L] > lRsi[L - 1] : lRsi[L] <= 60 && lRsi[L] >= 35 && lRsi[L] < lRsi[L - 1];
    const mOk = side > 0 ? lMacd.hist[L] > lMacd.hist[L - 1] : lMacd.hist[L] < lMacd.hist[L - 1];
    if (rOk && mOk) confluences.push("Momentum confirms (RSI in zone and turning, MACD histogram improving)");
    if (hasVol && vols[L] >= 1.2 * vAvg) confluences.push("Volume confirmation (1.2x or more of 20-bar average)");
    if (side > 0 ? bullEng || hammer : bearEng || shoot) confluences.push(side > 0 ? (bullEng ? "Bullish engulfing candle" : "Hammer candle") : (bearEng ? "Bearish engulfing candle" : "Shooting-star candle"));
    if (vw && side * (price - vw[L]) > 0) confluences.push("Price on the correct side of VWAP");
    add("At least 3 confluences", confluences.length >= 3, `${confluences.length} found`);

    // no chasing: price must not be stretched away from the EMA20
    const stretch = Math.abs(price - l20[L]) / A;
    add("Not chasing (price within 1.5 ATR of EMA20)", stretch <= 1.5, `${stretch.toFixed(2)} ATR from EMA20`);

    // ---- 4. Stop, targets, risk:reward
    const d = dp(price);
    const entry = rnd(price, d);
    const structStop = isNaN(level) ? NaN : level - side * 0.25 * A;
    const structDist = Math.abs(entry - structStop);
    const stop = rnd(!isNaN(structStop) && structDist >= 0.5 * A && structDist <= 3 * A ? structStop : entry - side * 1.5 * A, d);
    const risk = Math.abs(entry - stop); // from the rounded prices shown to the user
    const t1 = rnd(entry + side * 2 * risk, d), t2 = rnd(entry + side * 3 * risk, d);
    const roomOk = isNaN(opposing) || Math.abs(opposing - entry) >= 2 * risk;
    const rr = Math.abs(t1 - entry) / risk;
    add("Risk:reward at least 1:2 with room to target", roomOk && rr >= 1.999,
      roomOk ? `1:${rr.toFixed(2)}, risk ${risk.toFixed(d)}` : `Nearest ${side > 0 ? "resistance" : "support"} ${opposing.toFixed(d)} is closer than 2R`);

    // ---- 5. Position size = (capital * risk%) / |entry - stop|
    let qty = (a.capital * a.riskPct / 100) / risk;
    const maxByCapital = a.capital / entry;
    if (qty > maxByCapital) { qty = maxByCapital; warnings.push("Size capped by available capital (no leverage assumed), so actual risk is below your risk-per-trade target."); }
    qty = inp.market === "crypto" ? Math.floor(qty * 1e6) / 1e6 : Math.floor(qty);
    add("Position size is at least 1 unit", qty > 0, qty > 0 ? `${qty} units` : "Risk budget too small for one unit");

    candidate = {
      entry, stop_loss: stop, targets: [t1, t2], risk_reward: rnd(rr, 2),
      position_size: qty, risk_amount: rnd(qty * risk, 2),
    };
    const conf = Math.min(85, 45 + 8 * Math.max(0, confluences.length - 3) + (volRatio < 1.2 ? 5 : 0) + (rr >= 3 ? 5 : 0));
    (candidate as { confidence?: number }).confidence = conf;
  } else {
    add("At least 3 confluences", false, regime === "RANGING" ? "Skipped: no clear trend (range setups not supported)" : "Skipped: high volatility");
  }

  const pass = !checks.some((c) => !c.pass) && side !== 0 && candidate;
  const failed = checks.filter((c) => !c.pass);

  if (!pass || !candidate) {
    const why = failed.map((c) => `${c.rule} (${c.detail})`).join("; ");
    const out = emptyOutput(inp, regime, `WAIT: ${why}.`, warnings, confluences);
    return { output: out, checklist: checks, snapshot: { ...snapshot, candidate }, reviewedBy: "rules" };
  }

  const dir = side > 0 ? "BUY" : "SELL";
  if (side < 0 && inp.market === "stocks")
    warnings.push("Shorting stocks in the cash market is intraday only: the position must be closed the same day.");
  const out: SignalOutput = {
    symbol: inp.symbol, market_regime: regime, action: dir,
    entry: candidate.entry!, stop_loss: candidate.stop_loss!, targets: candidate.targets!,
    risk_reward: candidate.risk_reward!, position_size: candidate.position_size!, risk_amount: candidate.risk_amount!,
    confidence: (candidate as { confidence?: number }).confidence!, confluences,
    reasoning: `${regime} on the higher timeframe. ${confluences.length} confluences on the entry timeframe. Stop is placed beyond structure/ATR so risk is ${candidate.risk_amount} (${a.riskPct}% of capital) for a 1:${candidate.risk_reward} reward.`,
    invalidation: `${side > 0 ? "Close below" : "Close above"} ${candidate.stop_loss}, or a higher-timeframe regime change from ${regime}, or an entry-timeframe close ${side > 0 ? "below" : "above"} EMA50.`,
    warnings,
  };
  return { output: out, checklist: checks, snapshot, reviewedBy: "rules" };
}
