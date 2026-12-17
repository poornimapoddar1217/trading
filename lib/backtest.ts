/**
 * Replays history through the same rule engine the setup analyzer uses.
 * No look-ahead: a decision at the close of candle i sees entry candles up to i and only
 * higher-timeframe candles that had already finished. The order fills at the open of candle i+1.
 */
import { closePosition, exitOn, fillEntry, mustSquareOff, todayState, tradeStats } from "./execution";
import type { ClosedTrade, Costs, Order, Position, TradeStats } from "./execution";
import { analyzeSetup, HTF_BARS, LTF_BARS, MIN_HTF, MIN_LTF, validate } from "./signal";
import type { Candle, Market } from "./signalTypes";
import { istDay } from "./time";

export type BacktestInput = {
  symbol: string; market: Market; htf: Candle[]; ltf: Candle[];
  capital: number; riskPct: number; dailyLossLimitPct: number;
  costs: Costs; exitAt: 1 | 2; // close the whole trade at target 1 (2R) or target 2 (3R)
  from?: number;               // first decision time; earlier candles only warm up the indicators
};

export type BacktestResult = {
  symbol: string; from: number; to: number; candlesChecked: number;
  stats: TradeStats; returnPct: number; buyHoldPct: number; maxDrawdownPct: number;
  halves: [TradeStats, TradeStats];
  verdict: { label: string; tone: "good" | "warn" | "bad"; text: string };
  blockedBy: { rule: string; count: number }[]; // why the engine said WAIT, while flat
  cancelled: number;
  trades: ClosedTrade[]; equity: { t: number; value: number }[];
};

const gapOf = (c: Candle[]) => {
  const g = c.slice(1).map((x, i) => x.t - c[i].t).sort((a, b) => a - b);
  return g[g.length >> 1];
};

export function runBacktest(inp: BacktestInput): BacktestResult {
  const { htf, ltf, costs } = inp;
  if (!(inp.capital > 0) || !(inp.riskPct > 0)) throw new Error("Capital and risk per trade must be positive.");
  const errs = [...validate(htf, "Higher timeframe", MIN_HTF), ...validate(ltf, "Entry timeframe", MIN_LTF)];
  if (errs.length) throw new Error(errs.join("; "));
  const hGap = gapOf(htf), lGap = gapOf(ltf);
  if (lGap >= hGap) throw new Error("The entry timeframe must be shorter than the higher timeframe.");

  const closed: ClosedTrade[] = [], curve: { t: number; value: number }[] = [];
  const blocked = new Map<string, number>();
  let cash = inp.capital, pos: Position | null = null, order: Order | null = null;
  let h = 0, start = -1, cancelled = 0, peak = cash, maxDd = 0;

  for (let i = 0; i < ltf.length; i++) {
    const c = ltf[i], next = ltf[i + 1];
    const decisionTime = c.t + lGap;
    while (h < htf.length && htf[h].t + hGap <= decisionTime) h++; // htf[0..h) are finished
    if (start < 0) {
      if (i + 1 < MIN_LTF || h < MIN_HTF || (inp.from !== undefined && c.t < inp.from)) continue;
      start = i;
    }
    const lastOfDay = !next || istDay(next.t) !== istDay(c.t);

    if (order) {
      // Too late in the day to open a short that must be closed the same day.
      const f = mustSquareOff(order) && lastOfDay ? { cancelled: "late" } : fillEntry(order, c.o, c.t, costs, cash);
      if ("cancelled" in f) cancelled++; else pos = f;
      order = null;
    }
    if (pos) {
      const x = exitOn(pos, c, lastOfDay) ?? (next ? null : { price: c.c, reason: "end of data" as const });
      if (x) {
        const tr = closePosition(pos, x.price, c.t, x.reason, costs);
        closed.push(tr); cash += tr.pnl; pos = null;
      }
    }
    const value: number = cash + (pos ? pos.side * (c.c - pos.entry) * pos.qty : 0);
    curve.push({ t: c.t, value });
    peak = Math.max(peak, value); maxDd = Math.max(maxDd, (peak - value) / peak);

    if (pos || !next || cash <= 0) continue;
    const res = analyzeSetup({
      symbol: inp.symbol, market: inp.market,
      htf: htf.slice(Math.max(0, h - HTF_BARS), h), ltf: ltf.slice(Math.max(0, i + 1 - LTF_BARS), i + 1),
      account: {
        capital: cash, riskPct: inp.riskPct, dailyLossLimitPct: inp.dailyLossLimitPct,
        openPositions: 0, maxOpenPositions: 1, ...todayState(closed, decisionTime),
      },
    });
    const o = res.output;
    if (o.action === "WAIT") {
      for (const k of res.checklist) if (!k.pass) blocked.set(k.rule, (blocked.get(k.rule) ?? 0) + 1);
    } else {
      order = {
        symbol: inp.symbol, market: inp.market, side: o.action === "BUY" ? 1 : -1, qty: o.position_size,
        stop: o.stop_loss, target: o.targets[inp.exitAt - 1], riskBudget: (cash * inp.riskPct) / 100,
      };
    }
  }
  if (start < 0) throw new Error(`Not enough history: the first decision needs ${MIN_HTF} finished higher-timeframe candles and ${MIN_LTF} entry candles before it.`);

  const from = ltf[start].t, to = ltf[ltf.length - 1].t, mid = (from + to) / 2;
  const stats = tradeStats(closed);
  const halves: [TradeStats, TradeStats] = [tradeStats(closed.filter((x) => x.openedAt < mid)), tradeStats(closed.filter((x) => x.openedAt >= mid))];
  const step = Math.ceil(curve.length / 400);
  return {
    symbol: inp.symbol, from, to, candlesChecked: curve.length, stats, halves,
    returnPct: (cash / inp.capital - 1) * 100,
    buyHoldPct: (ltf[ltf.length - 1].c / ltf[start].c - 1) * 100,
    maxDrawdownPct: maxDd * 100,
    verdict: judge(stats, halves), cancelled,
    blockedBy: [...blocked].map(([rule, count]) => ({ rule, count })).sort((a, b) => b.count - a.count),
    trades: closed, equity: curve.filter((_, i) => i % step === 0 || i === curve.length - 1),
  };
}

export function judge(s: TradeStats, halves: [TradeStats, TradeStats]): BacktestResult["verdict"] {
  if (s.trades < 30)
    return { label: "Too few trades to judge", tone: "warn", text: `${s.trades} trades. At least 30 are needed before the result means much; test a longer period or more symbols.` };
  if (s.avgR <= 0)
    return { label: "No edge after costs", tone: "bad", text: "The rules lost money on average over this period. Do not trade them on this symbol." };
  if ((s.tStat ?? 0) < 2)
    return { label: "Positive, but could be luck", tone: "warn", text: "The average trade made money, but the results vary too much to rule out chance." };
  if (halves.some((x) => x.avgR <= 0))
    return { label: "Unstable", tone: "warn", text: "Profitable overall, but one half of the period lost money on average." };
  return { label: "Worth paper trading", tone: "good", text: "Profitable after costs in both halves of the period. Past results do not predict future ones; confirm on paper first." };
}
