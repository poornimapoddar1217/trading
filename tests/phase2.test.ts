import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoundTrips, normalizeTrades } from "../lib/analyzer";
import { judge, runBacktest } from "../lib/backtest";
import { demoCandles, demoHistory, fetchEngineCandles, fetchUpstoxCandles } from "../lib/candles";
import { closePosition, exitOn, fillEntry, todayState, tradeStats } from "../lib/execution";
import type { ClosedTrade, Order, Position } from "../lib/execution";
import { advance, closeManually, equity, newPaperState, paperAccount, placeOrder } from "../lib/paper";
import type { PaperOrderInput } from "../lib/paper";
import { analyzeSetup } from "../lib/signal";
import type { Candle } from "../lib/signalTypes";

const free = { costPct: 0, flatFee: 0, slippagePct: 0 };
const at = (s: string) => new Date(`${s}+05:30`).getTime();
const T0 = at("2026-03-02T10:00:00"), MIN = 60_000, DAY = 86_400_000; // T0 is a Monday
const bar = (t: number, o: number, h: number, l: number, c: number): Candle => ({ t, o, h, l, c, v: 1000 });
const long: Order = { symbol: "X", market: "stocks", side: 1, qty: 100, stop: 95, target: 110, riskBudget: 500 };
const short: Order = { ...long, side: -1, stop: 105, target: 90 };
const pos = (o: Order): Position => ({ ...o, entry: 100, openedAt: T0 });

test("stop wins when one candle touches both stop and target", () => {
  assert.deepEqual(exitOn(pos(long), bar(T0, 100, 111, 94, 100), false), { price: 95, reason: "stop" });
  assert.deepEqual(exitOn(pos(short), bar(T0, 100, 106, 89, 100), false), { price: 105, reason: "stop" });
});

test("gaps fill at the open", () => {
  assert.deepEqual(exitOn(pos(long), bar(T0, 90, 92, 89, 91), false), { price: 90, reason: "stop" });
  assert.deepEqual(exitOn(pos(long), bar(T0, 113, 114, 112, 113), false), { price: 113, reason: "target" });
});

test("only stock shorts are squared off at the end of the day", () => {
  const quiet = bar(T0, 100, 101, 99, 100);
  assert.equal(exitOn(pos(short), quiet, true)?.reason, "square-off");
  assert.equal(exitOn(pos(long), quiet, true), null);
  assert.equal(exitOn(pos({ ...short, market: "crypto" }), quiet, true), null);
});

test("a worse fill shrinks the size so risk stays in budget; fills past the stop or target cancel", () => {
  assert.equal((fillEntry(long, 103, T0, free, 1e9) as Position).qty, 62); // 500 / 8
  assert.ok("cancelled" in fillEntry(long, 94, T0, free, 1e9));
  assert.ok("cancelled" in fillEntry(long, 111, T0, free, 1e9));
  assert.equal((fillEntry(long, 100, T0, free, 1000) as Position).qty, 10); // cash cap
});

test("costs and slippage are charged on both sides", () => {
  const t = closePosition(pos(long), 95, T0, "stop", { costPct: 0.1, flatFee: 20, slippagePct: 1 });
  assert.ok(Math.abs(t.exit - 94.05) < 1e-9);
  assert.ok(Math.abs(t.costs - (194.05 * 100 * 0.001 + 40)) < 1e-9);
  assert.ok(Math.abs(t.pnl - (-595 - t.costs)) < 1e-9);
  assert.equal(closePosition(pos(long), 110, T0, "target", free).r, 2);
});

const done = (pnl: number, closedAt: number) => ({ pnl, closedAt, r: pnl / 100, costR: 0, costs: 0 }) as ClosedTrade;
test("today's losses reset on the next Indian day", () => {
  const c = [done(-9, T0 - DAY), done(5, T0), done(-1, T0 + 1), done(-2, T0 + 2)];
  assert.deepEqual(todayState(c, T0 + 3), { dailyPnl: 2, consecutiveLosses: 2 });
  assert.deepEqual(todayState(c, T0 + DAY), { dailyPnl: 0, consecutiveLosses: 0 });
});

const hist = demoHistory(620, 7, at("2026-06-01T08:00:00"));
const bt = (d: { htf: Candle[]; ltf: Candle[] }) => runBacktest({
  symbol: "X", market: "stocks", ...d, capital: 500000, riskPct: 1, dailyLossLimitPct: 3, costs: free, exitAt: 1,
});
const base = bt(hist);

test("no look-ahead: rewriting the future does not change earlier trades", () => {
  const cut = Math.floor(hist.ltf.length * 0.8), cutT = hist.ltf[cut].t;
  const x3 = (c: Candle) => ({ ...c, o: c.o * 3, h: c.h * 3, l: c.l * 3, c: c.c * 3 });
  // Every daily candle that had not finished at the cut is rewritten too.
  const changed = bt({ htf: hist.htf.map((c) => (c.t + DAY > cutT ? x3(c) : c)), ltf: hist.ltf.map((c, i) => (i >= cut ? x3(c) : c)) });
  const before = (r: typeof base) => r.trades.filter((t) => t.closedAt < cutT);
  assert.ok(before(base).length > 5);
  assert.deepEqual(before(base), before(changed));
});

test("backtest books add up, entries fill at the open, and size stays within cash", () => {
  assert.ok(Math.abs(base.stats.netPnl - (base.equity.at(-1)!.value - 500000)) < 1e-6);
  let cash = 500000;
  for (const t of base.trades) {
    assert.ok(t.entry * t.qty <= cash + 1e-6);
    assert.equal(t.entry, hist.ltf.find((c) => c.t === t.openedAt)!.o);
    cash += t.pnl;
  }
  assert.throws(() => bt({ htf: hist.htf.slice(-100), ltf: hist.ltf }), /need at least 210/);
});

test("verdict needs enough trades, an edge after costs, and stability", () => {
  const s = (trades: number, avgR: number, tStat: number) => ({ ...tradeStats([]), trades, avgR, tStat });
  const ok = s(50, 0.3, 3);
  assert.equal(judge(s(10, 2, 9), [ok, ok]).tone, "warn");
  assert.equal(judge(s(50, -0.1, -1), [ok, ok]).tone, "bad");
  assert.equal(judge(s(50, 0.1, 1), [ok, ok]).tone, "warn");
  assert.equal(judge(ok, [ok, s(25, -0.1, -1)]).label, "Unstable");
  assert.equal(judge(ok, [ok, ok]).tone, "good");
});

const order = (symbol = "X", output: Partial<PaperOrderInput["output"]> = {}): PaperOrderInput => ({
  market: "stocks", instrumentKey: `K|${symbol}`,
  output: { symbol, action: "BUY", entry: 100, stop_loss: 95, targets: [110, 115], position_size: 1000, ...output },
});
const paper = () => newPaperState({ startCapital: 100000, costs: free });

test("paper order waits for the next price, then fills and hits its target", () => {
  let s = placeOrder(paper(), order(), T0);
  assert.equal(s.pending.length, 1);
  const early = bar(T0 - MIN, 100, 120, 80, 100); // before the order existed: must be ignored
  s = advance(s, { "K|X": [early, bar(T0, 101, 102, 100, 101)] }, T0 + MIN);
  assert.equal(s.open[0].entry, 101);
  assert.equal(s.open[0].qty, 166); // 1% of 100000 over 6 of risk
  const feed = { "K|X": [bar(T0, 101, 102, 100, 101), bar(T0 + MIN, 101, 112, 101, 111)] };
  s = advance(s, feed, T0 + 2 * MIN);
  assert.equal(s.open.length, 0);
  assert.equal(s.closed[0].reason, "target");
  assert.equal(equity(s), 100000 + 9 * 166);
  assert.deepEqual(advance(s, feed, T0 + 2 * MIN), s); // the same prices again change nothing
});

test("paper short is closed at the session end, not carried", () => {
  const t = at("2026-03-02T15:28:00"), feed = { "K|X": [bar(t, 100, 101, 99, 100), bar(t + MIN, 100, 101, 99, 99)] };
  const s = placeOrder(paper(), order("X", { action: "SELL", stop_loss: 105, targets: [90, 85] }), t);
  assert.equal(advance(s, feed, t + MIN + 1).open.length, 1); // 15:29, still trading
  assert.equal(advance(s, feed, at("2026-03-02T15:31:00")).closed[0].reason, "square-off");
});

test("paper risk gates block orders", () => {
  let s = placeOrder(paper(), order("A"), T0);
  assert.throws(() => placeOrder(s, order("A"), T0), /averaging down/);
  s = placeOrder(placeOrder(s, order("B"), T0), order("C"), T0);
  assert.throws(() => placeOrder(s, order("D"), T0), /limit of 3/);
  const lost = (...p: number[]) => ({ ...paper(), closed: p.map((x, i) => done(x, T0 + i)) });
  assert.throws(() => placeOrder(lost(-1, -1, -1), order(), T0 + 9), /3 losses/);
  assert.throws(() => placeOrder(lost(-4000), order(), T0 + 9), /daily loss/i);
  assert.equal(placeOrder(lost(-1, -1, -1), order(), T0 + DAY).pending.length, 1);
  assert.throws(() => placeOrder(paper(), order("X", { stop_loss: 101 }), T0), /wrong side/);
  assert.throws(() => placeOrder(paper(), order("X", { action: "WAIT" }), T0), /Only BUY or SELL/);
});

test("manual trades need a price to close; pending orders can be withdrawn", () => {
  const s = placeOrder(paper(), { ...order(), instrumentKey: null }, T0);
  assert.equal(s.open.length, 1);
  assert.equal(paperAccount(s, T0).openPositions, 1);
  assert.throws(() => closeManually(s, "1", null, T0), /exit price/);
  assert.equal(closeManually(s, "1", 105, T0).closed[0].pnl, 1000); // 200 shares x 5
  assert.equal(closeManually(placeOrder(paper(), order(), T0), "1", null, T0).pending.length, 0);
});

test("Upstox candles: allowed ranges, full coverage, no unfinished candles", async () => {
  const urls: string[] = [], real = globalThis.fetch, now = at("2026-03-02T10:20:00");
  const row = (s: string) => [`${s}+05:30`, 1, 1, 1, 1, 1, 0];
  process.env.UPSTOX_ACCESS_TOKEN = "test";
  globalThis.fetch = (async (u: string) => {
    urls.push(u);
    const candles = u.includes("intraday") ? [row("2026-03-02T10:15:00"), row("2026-03-02T09:45:00")]
      : u.includes("days/1") ? [row("2026-03-02T00:00:00"), row("2026-02-27T00:00:00")] : [row("2026-02-27T15:15:00")];
    return new Response(JSON.stringify({ data: { candles } }));
  }) as typeof fetch;
  try {
    await fetchUpstoxCandles("NSE_EQ|X", "30minute", now - 400 * DAY, now);
    assert.ok(urls[0].includes("/v3/historical-candle/NSE_EQ%7CX/minutes/30/"));
    const ranges = urls.filter((u) => !u.includes("intraday")).map((u) => u.split("/").slice(-2).map((d) => Date.parse(d) / DAY));
    ranges.forEach(([to, from], i) => {
      assert.ok(to >= from && to - from <= 89);
      if (i) assert.equal(from, ranges[i - 1][0] + 1);
    });
    assert.equal(ranges.at(-1)![0], Date.parse("2026-03-02") / DAY);
    const d = await fetchEngineCandles("NSE_EQ|X", 30, now);
    assert.deepEqual(d.ltf.map((c) => c.t), [at("2026-02-27T15:15:00"), at("2026-03-02T09:45:00")]);
    assert.deepEqual(d.htf.map((c) => c.t), [at("2026-02-27T00:00:00")]);
  } finally { globalThis.fetch = real; delete process.env.UPSTOX_ACCESS_TOKEN; }
});

test("setup analyzer gives BUY, SELL and WAIT", () => {
  const account = { capital: 500000, riskPct: 1, dailyPnl: 0, dailyLossLimitPct: 3, openPositions: 0, maxOpenPositions: 3, consecutiveLosses: 0 };
  const run = (d: ReturnType<typeof demoCandles>) => analyzeSetup({ symbol: "X", market: "stocks", ...d, account }).output;
  const up = demoCandles("uptrend");
  const flip = (c: Candle): Candle => ({ ...c, o: 1e5 / c.o, h: 1e5 / c.l, l: 1e5 / c.h, c: 1e5 / c.c });
  const sell = run({ htf: up.htf.map(flip), ltf: up.ltf.map(flip) }); // the uptrend turned upside down
  assert.equal(run(up).action, "BUY");
  assert.equal(sell.action, "SELL");
  assert.ok(sell.stop_loss > sell.entry && sell.targets[0] < sell.entry);
  assert.ok(sell.warnings.some((w) => w.includes("intraday only")));
  assert.equal(run(demoCandles("downtrend")).action, "WAIT"); // too stretched from the EMA20
  assert.equal(run(demoCandles("ranging")).action, "WAIT");
});

test("a same-day sell listed before its buy is still matched", () => {
  const date = "2026-03-02", rt = matchRoundTrips(normalizeTrades([
    { date, symbol: "X", side: "SELL", qty: 1, price: 12 }, { date, symbol: "X", side: "BUY", qty: 1, price: 10 }]));
  assert.equal(rt.length, 1);
  assert.equal(rt[0].pnl, 2);
});
