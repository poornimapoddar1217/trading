/**
 * Simulated order fills, shared by the backtest and the paper account so both follow the same rules.
 * Nothing here talks to a broker.
 *
 * Deliberately pessimistic: if one candle touches both stop and target, the stop is assumed to fill first,
 * and a gap through the stop fills at the (worse) open.
 */
import type { Account, Candle, Market } from "./signalTypes";
import { istDay } from "./time";

export type Costs = {
  costPct: number;     // brokerage, taxes and charges, % of traded value per side
  flatFee: number;     // fixed fee per order
  slippagePct: number; // % per side on market fills
};
// Rough estimate for NSE delivery trades. Check your own contract notes.
export const DEFAULT_COSTS: Costs = { costPct: 0.12, flatFee: 20, slippagePct: 0.05 };

export type Order = {
  symbol: string; market: Market; side: 1 | -1;
  qty: number; stop: number; target: number;
  riskBudget: number; // most this trade may lose at the stop, before costs
};
export type Position = Order & { entry: number; openedAt: number };
export type ExitReason = "stop" | "target" | "square-off" | "manual" | "end of data";
export type ClosedTrade = {
  symbol: string; action: "BUY" | "SELL"; qty: number; entry: number; exit: number;
  openedAt: number; closedAt: number; costs: number; pnl: number; r: number; costR: number; reason: ExitReason;
};

export const roundQty = (q: number, market: Market) => (market === "crypto" ? Math.floor(q * 1e6) / 1e6 : Math.floor(q));

/** Fill at `price`. The quantity can only shrink, so a worse fill never raises the risk. */
export function fillEntry(o: Order, price: number, t: number, costs: Costs, maxNotional: number): Position | { cancelled: string } {
  const entry = price * (1 + (o.side * costs.slippagePct) / 100);
  if (o.side * (entry - o.stop) <= 0) return { cancelled: "Price was already beyond the stop" };
  if (o.side * (o.target - entry) <= 0) return { cancelled: "Price was already beyond the target" };
  const qty = roundQty(Math.min(o.qty, o.riskBudget / Math.abs(entry - o.stop), maxNotional / entry), o.market);
  if (!(qty > 0)) return { cancelled: "Not enough risk budget or cash for one unit" };
  return { ...o, qty, entry, openedAt: t };
}

/** Stocks sold short in the cash market cannot be carried overnight. */
export const mustSquareOff = (p: Order) => p.market === "stocks" && p.side < 0;

export function exitOn(p: Position, c: Candle, lastOfDay: boolean): { price: number; reason: ExitReason } | null {
  const s = p.side;
  if (s * (c.o - p.stop) <= 0) return { price: c.o, reason: "stop" };
  if (s * (c.o - p.target) >= 0) return { price: c.o, reason: "target" };
  if (s > 0 ? c.l <= p.stop : c.h >= p.stop) return { price: p.stop, reason: "stop" };
  if (s > 0 ? c.h >= p.target : c.l <= p.target) return { price: p.target, reason: "target" };
  if (lastOfDay && mustSquareOff(p)) return { price: c.c, reason: "square-off" };
  return null;
}

export function closePosition(p: Position, price: number, t: number, reason: ExitReason, costs: Costs): ClosedTrade {
  // A target is a limit order, so it gets no slippage. Everything else is a market fill.
  const exit = reason === "target" ? price : price * (1 - (p.side * costs.slippagePct) / 100);
  const fees = ((p.entry + exit) * p.qty * costs.costPct) / 100 + 2 * costs.flatFee;
  const pnl = p.side * (exit - p.entry) * p.qty - fees;
  const risk = Math.abs(p.entry - p.stop) * p.qty;
  return {
    symbol: p.symbol, action: p.side > 0 ? "BUY" : "SELL", qty: p.qty, entry: p.entry, exit,
    openedAt: p.openedAt, closedAt: t, costs: fees, pnl, r: pnl / risk, costR: fees / risk, reason,
  };
}

/** Today's realized P&L and current losing run. Both reset each Indian calendar day. `closed` is oldest first. */
export function todayState(closed: ClosedTrade[], now: number): Pick<Account, "dailyPnl" | "consecutiveLosses"> {
  const day = istDay(now);
  let dailyPnl = 0, consecutiveLosses = 0, run = true;
  for (let i = closed.length - 1; i >= 0 && istDay(closed[i].closedAt) === day; i--) {
    dailyPnl += closed[i].pnl;
    if (closed[i].pnl > 0) run = false;
    if (run) consecutiveLosses++;
  }
  return { dailyPnl, consecutiveLosses };
}

export type TradeStats = {
  trades: number; winRatePct: number; netPnl: number; costs: number;
  profitFactor: number | null; avgR: number; avgCostR: number; tStat: number | null;
};
export function tradeStats(ts: ClosedTrade[]): TradeStats {
  const n = ts.length, sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const win = sum(ts.filter((x) => x.pnl > 0).map((x) => x.pnl)), loss = -sum(ts.filter((x) => x.pnl <= 0).map((x) => x.pnl));
  const avgR = n ? sum(ts.map((x) => x.r)) / n : 0;
  const sd = n > 1 ? Math.sqrt(sum(ts.map((x) => (x.r - avgR) ** 2)) / (n - 1)) : 0;
  return {
    trades: n, winRatePct: n ? (ts.filter((x) => x.pnl > 0).length / n) * 100 : 0,
    netPnl: sum(ts.map((x) => x.pnl)), costs: sum(ts.map((x) => x.costs)),
    profitFactor: loss ? win / loss : null, avgR, avgCostR: n ? sum(ts.map((x) => x.costR)) / n : 0, tStat: sd ? avgR / (sd / Math.sqrt(n)) : null,
  };
}
