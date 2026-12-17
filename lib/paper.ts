/**
 * Paper account rules: fake money, same fills as the backtest. Pure functions, no files or network.
 * The risk gates here are plain code and run on every order; nothing in the UI can skip them.
 */
import { closePosition, DEFAULT_COSTS, exitOn, fillEntry, todayState } from "./execution";
import type { ClosedTrade, Costs, Order, Position } from "./execution";
import type { Account, Candle, SignalOutput } from "./signalTypes";
import { istDay, nseClose } from "./time";

export type PaperSettings = { startCapital: number; riskPct: number; dailyLossLimitPct: number; maxOpenPositions: number; costs: Costs };
/** Without an instrumentKey there is no price feed, so the trade is closed by hand. */
type Tracked = { id: string; instrumentKey: string | null; lastT: number };
export type PaperPending = Order & Tracked & { createdAt: number };
export type PaperPosition = Position & Tracked & { lastPrice: number };
export type PaperState = {
  settings: PaperSettings; nextId: number;
  pending: PaperPending[]; open: PaperPosition[]; closed: ClosedTrade[];
  cancelled: { symbol: string; t: number; reason: string }[];
};

export const newPaperState = (s: Partial<PaperSettings> = {}): PaperState => ({
  settings: { startCapital: 500000, riskPct: 1, dailyLossLimitPct: 3, maxOpenPositions: 3, costs: DEFAULT_COSTS, ...s },
  nextId: 1, pending: [], open: [], closed: [], cancelled: [],
});

/** Realized equity: starting capital plus closed trades. */
export const equity = (s: PaperState) => s.settings.startCapital + s.closed.reduce((a, x) => a + x.pnl, 0);
const freeCash = (s: PaperState) => equity(s) - s.open.reduce((a, p) => a + p.entry * p.qty, 0);

export function paperAccount(s: PaperState, now: number): Account {
  const { riskPct, dailyLossLimitPct, maxOpenPositions } = s.settings;
  return {
    capital: equity(s), riskPct, dailyLossLimitPct, maxOpenPositions, ...todayState(s.closed, now),
    openPositions: s.open.length + s.pending.length, openSymbols: [...s.open, ...s.pending].map((x) => x.symbol),
  };
}

export type PaperOrderInput = {
  output: Pick<SignalOutput, "symbol" | "action" | "entry" | "stop_loss" | "targets" | "position_size">;
  market: Order["market"]; instrumentKey: string | null;
};

/** Adds an order or throws with the rule that blocked it. Returns a new state. */
export function placeOrder(s: PaperState, inp: PaperOrderInput, now: number): PaperState {
  const o = inp.output, a = paperAccount(s, now);
  if (o.action !== "BUY" && o.action !== "SELL") throw new Error("Only BUY or SELL signals can be paper traded.");
  const side = o.action === "BUY" ? 1 : -1, target = o.targets?.[0];
  if (!o.symbol || ![o.entry, o.stop_loss, target, o.position_size].every((n) => Number.isFinite(n) && n > 0))
    throw new Error("The signal is missing a price or size.");
  if (side * (o.entry - o.stop_loss) <= 0 || side * (target - o.entry) <= 0) throw new Error("Stop and target are on the wrong side of the entry.");
  if (a.capital <= 0) throw new Error("The paper account has no money left.");
  if (a.openPositions >= a.maxOpenPositions) throw new Error(`Blocked: already at the limit of ${a.maxOpenPositions} positions.`);
  if (a.openSymbols!.includes(o.symbol)) throw new Error(`Blocked: you already have a ${o.symbol} trade (no averaging down).`);
  if (a.dailyPnl <= -(a.capital * a.dailyLossLimitPct) / 100) throw new Error("Blocked: daily loss limit reached. Stop for today.");
  if (a.consecutiveLosses >= 3) throw new Error("Blocked: 3 losses in a row. Stop for today.");

  const id = String(s.nextId);
  const order: PaperPending = {
    id, instrumentKey: inp.instrumentKey, createdAt: now, lastT: now, symbol: o.symbol, market: inp.market, side,
    qty: o.position_size, stop: o.stop_loss, target, riskBudget: (a.capital * a.riskPct) / 100,
  };
  const next = { ...s, nextId: s.nextId + 1 };
  if (inp.instrumentKey) return { ...next, pending: [...s.pending, order] }; // fills at the next market candle
  const f = fillEntry(order, o.entry, now, s.settings.costs, freeCash(s));
  if ("cancelled" in f) throw new Error(`Not filled: ${f.cancelled}.`);
  const { createdAt, ...filled } = { ...order, ...f };
  return { ...next, open: [...s.open, { ...filled, lastPrice: o.entry }] };
}

/**
 * Runs every candle that has arrived since the last check, in time order across all trades,
 * so cash is the same as if the account had been watched live.
 */
export function advance(s: PaperState, feeds: Record<string, Candle[]>, now: number): PaperState {
  const st: PaperState = { ...s, pending: [...s.pending], open: s.open.map((p) => ({ ...p })), closed: [...s.closed], cancelled: [...s.cancelled] };
  const events = [...s.pending, ...s.open].flatMap((x) => {
    const cs = (x.instrumentKey && feeds[x.instrumentKey]) || [];
    return cs.map((c, i) => ({ id: x.id, c, next: cs[i + 1] })).filter((e) => e.c.t >= x.lastT);
  }).sort((a, b) => a.c.t - b.c.t);

  for (const { id, c, next } of events) {
    const lastOfDay = next ? istDay(next.t) !== istDay(c.t) : now >= nseClose(c.t);
    const pi = st.pending.findIndex((x) => x.id === id);
    if (pi >= 0) {
      const [{ createdAt, ...o }] = st.pending.splice(pi, 1);
      const f = fillEntry(o, c.o, c.t, st.settings.costs, freeCash(st));
      if ("cancelled" in f) { st.cancelled.push({ symbol: o.symbol, t: c.t, reason: f.cancelled }); continue; }
      st.open.push({ ...o, ...f, lastPrice: c.o });
    }
    const p = st.open.find((x) => x.id === id);
    if (!p) continue;
    p.lastT = c.t; p.lastPrice = c.c;
    const x = exitOn(p, c, lastOfDay);
    if (x) {
      st.closed.push(closePosition(p, x.price, c.t, x.reason, st.settings.costs));
      st.open = st.open.filter((q) => q.id !== id);
    }
  }
  return st;
}

/** Close by hand, or withdraw an order that has not filled yet. */
export function closeManually(s: PaperState, id: string, price: number | null, now: number): PaperState {
  if (s.pending.some((x) => x.id === id)) return { ...s, pending: s.pending.filter((x) => x.id !== id) };
  const p = s.open.find((x) => x.id === id);
  if (!p) throw new Error("That trade is no longer open.");
  const at = price ?? (p.instrumentKey ? p.lastPrice : null);
  if (at === null || !Number.isFinite(at) || at <= 0) throw new Error("Enter the exit price.");
  return { ...s, open: s.open.filter((x) => x.id !== id), closed: [...s.closed, closePosition(p, at, now, "manual", s.settings.costs)] };
}
