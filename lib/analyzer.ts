import type { Advanced, Breakdown, Config, Finding, Group, Holding, Metrics, PortfolioView, RoundTrip, Trade } from "./types";

const DAY = 86_400_000;
const t = (d: string) => new Date(d).getTime();
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function normalizeTrades(rows: Trade[]): Trade[] {
  return rows
    .map((r) => ({
      date: r.date,
      symbol: String(r.symbol),
      side: (String(r.side).toUpperCase().startsWith("B") ? "BUY" : "SELL") as Trade["side"],
      qty: Number(r.qty),
      price: Number(r.price),
    }))
    .filter((r) => r.symbol && r.qty > 0 && r.price > 0 && !isNaN(t(r.date)))
    // Upstox gives a date without a time, so same-day order is unknown: put buys first or intraday sells go unmatched.
    .sort((a, b) => t(a.date) - t(b.date) || a.side.localeCompare(b.side));
}

/** FIFO-match buys to sells per symbol into closed round trips. */
export function matchRoundTrips(trades: Trade[]): RoundTrip[] {
  const lots = new Map<string, { qty: number; price: number; date: number }[]>();
  const out: RoundTrip[] = [];
  for (const tr of trades) {
    const q = lots.get(tr.symbol) ?? [];
    lots.set(tr.symbol, q);
    if (tr.side === "BUY") {
      q.push({ qty: tr.qty, price: tr.price, date: t(tr.date) });
      continue;
    }
    let rem = tr.qty;
    while (rem > 0 && q.length) {
      const lot = q[0];
      const m = Math.min(lot.qty, rem);
      out.push({
        symbol: tr.symbol, qty: m, buy: lot.price, sell: tr.price,
        open: lot.date, close: t(tr.date),
        pnl: (tr.price - lot.price) * m,
        holdDays: Math.round((t(tr.date) - lot.date) / DAY),
        cost: lot.price * m,
      });
      lot.qty -= m;
      rem -= m;
      if (lot.qty <= 1e-12) q.shift();
    }
  }
  return out;
}

export function computeMetrics(rt: RoundTrip[]): Metrics {
  const wins = rt.filter((x) => x.pnl > 0);
  const losses = rt.filter((x) => x.pnl <= 0);
  let peak = 0, eq = 0, dd = 0;
  for (const x of [...rt].sort((a, b) => a.close - b.close)) {
    eq += x.pnl;
    peak = Math.max(peak, eq);
    dd = Math.min(dd, eq - peak);
  }
  const grossLoss = Math.abs(sum(losses.map((x) => x.pnl)));
  return {
    closedTrades: rt.length,
    totalPnl: r2(sum(rt.map((x) => x.pnl))),
    winRatePct: rt.length ? Math.round((wins.length / rt.length) * 1000) / 10 : 0,
    avgWin: r2(mean(wins.map((x) => x.pnl))),
    avgLoss: r2(mean(losses.map((x) => x.pnl))),
    profitFactor: grossLoss ? r2(sum(wins.map((x) => x.pnl)) / grossLoss) : null,
    maxDrawdown: r2(dd),
    avgHoldWinners: Math.round(mean(wins.map((x) => x.holdDays)) * 10) / 10,
    avgHoldLosers: Math.round(mean(losses.map((x) => x.holdDays)) * 10) / 10,
  };
}

export function portfolioView(h: Holding[]): PortfolioView {
  if (!h.length) return { positions: 0, totalValue: 0, topHolding: null, deepLosers: [], bigWinners: [] };
  const total = sum(h.map((x) => x.qty * x.ltp));
  const rows = h.map((x) => ({
    symbol: x.symbol,
    pnlPct: Math.round((x.ltp / x.avg_price - 1) * 1000) / 10,
    weightPct: Math.round(((x.qty * x.ltp) / total) * 1000) / 10,
  }));
  const top = [...rows].sort((a, b) => b.weightPct - a.weightPct)[0];
  return {
    positions: h.length,
    totalValue: r2(total),
    topHolding: { symbol: top.symbol, weightPct: top.weightPct },
    deepLosers: rows.filter((r) => r.pnlPct < -20),
    bigWinners: rows.filter((r) => r.pnlPct > 40),
  };
}

export function buildFindings(trades: Trade[], rt: RoundTrip[], m: Metrics, pv: PortfolioView, cfg: Config): Finding[] {
  const f: Finding[] = [];
  const add = (severity: Finding["severity"], title: string, why: string, action: string) =>
    f.push({ severity, title, why, action });

  const perDay = new Map<string, number>();
  for (const tr of trades) perDay.set(tr.date.slice(0, 10), (perDay.get(tr.date.slice(0, 10)) ?? 0) + 1);
  const busy = [...perDay.values()].filter((n) => n > cfg.maxTradesPerDay).length;
  if (busy)
    add("medium", "Overtrading days", `${busy} days had more than ${cfg.maxTradesPerDay} trades.`,
      "Cap yourself at a fixed number of trades per day.");

  if (m.closedTrades >= 5) {
    if (m.avgLoss && Math.abs(m.avgLoss) > m.avgWin)
      add("high", "Losses bigger than wins", `Avg loss ${m.avgLoss} vs avg win ${m.avgWin}.`,
        "Set a stop-loss before entry; skip trades where reward is under 1.5x risk.");
    if (m.avgHoldLosers > m.avgHoldWinners * 1.5)
      add("high", "Holding losers longer than winners",
        `Losers held ${m.avgHoldLosers}d vs winners ${m.avgHoldWinners}d.`,
        "Cut losers by a rule (e.g. -7%), let winners run with a trailing stop.");

    let rev = 0;
    const bySym = new Map<string, RoundTrip[]>();
    for (const x of rt) bySym.set(x.symbol, [...(bySym.get(x.symbol) ?? []), x]);
    for (const g of bySym.values()) {
      g.sort((a, b) => a.close - b.close);
      for (let i = 1; i < g.length; i++) {
        const p = g[i - 1], c = g[i];
        if (p.pnl < 0 && (c.open - p.close) / DAY <= 1 && c.cost > p.cost * 1.3) rev++;
      }
    }
    if (rev)
      add("high", "Possible revenge trades",
        `${rev} times you re-entered a stock right after a loss with a larger size.`,
        "After a loss, wait one session before re-entering that stock.");
    if (m.profitFactor !== null && m.profitFactor < 1)
      add("high", "Strategy is losing money overall", `Profit factor ${m.profitFactor} (below 1.0).`,
        "Halve position size until it is above 1.2 over 20+ trades.");
  }

  if (pv.topHolding && pv.topHolding.weightPct > cfg.maxPositionPct)
    add("medium", `${pv.topHolding.symbol} is too large`,
      `${pv.topHolding.weightPct}% of portfolio (limit ${cfg.maxPositionPct}%).`, "Trim to within your limit.");
  for (const x of pv.deepLosers)
    add("medium", `${x.symbol} down ${Math.abs(x.pnlPct)}%`, `Weight ${x.weightPct}% of portfolio.`,
      "Re-check the thesis; if it is broken, exit rather than average down.");
  for (const x of pv.bigWinners)
    add("low", `${x.symbol} up ${x.pnlPct}%`, `Weight ${x.weightPct}% of portfolio.`,
      "Consider a trailing stop or partial profit booking.");

  const order = { high: 0, medium: 1, low: 2 };
  return f.sort((a, b) => order[a.severity] - order[b.severity]);
}

export function parseCsvTrades(text: string): Trade[] {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const cols = head.split(",").map((c) => c.trim().toLowerCase());
  const idx = (n: string) => cols.indexOf(n);
  return lines.filter(Boolean).map((l) => {
    const c = l.split(",");
    return {
      date: c[idx("date")], symbol: c[idx("symbol")], side: c[idx("side")] as Trade["side"],
      qty: Number(c[idx("qty")]), price: Number(c[idx("price")]),
    };
  });
}

const CRYPTO = new Set(["BTC","ETH","SOL","XRP","DOGE","ADA","MATIC","BNB","DOT","LTC","SHIB","AVAX","LINK","USDT"]);
const isCrypto = (s: string) => CRYPTO.has(s.toUpperCase().replace(/(USDT|INR|-INR|\/INR)$/, ""));
const style = (d: number) => (d < 1 ? "Intraday" : d <= 7 ? "Short swing (1-7d)" : d <= 30 ? "Swing (8-30d)" : "Positional (30d+)");
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function group(rt: RoundTrip[], keyOf: (x: RoundTrip) => string): Group[] {
  const m = new Map<string, RoundTrip[]>();
  for (const x of rt) m.set(keyOf(x), [...(m.get(keyOf(x)) ?? []), x]);
  const totalAbs = sum(rt.map((x) => Math.abs(x.pnl))) || 1;
  return [...m.entries()].map(([key, g]) => {
    const pnl = sum(g.map((x) => x.pnl));
    return {
      key, trades: g.length, pnl: r2(pnl),
      winRatePct: Math.round((g.filter((x) => x.pnl > 0).length / g.length) * 1000) / 10,
      avgReturnPct: r2(mean(g.map((x) => (x.sell / x.buy - 1) * 100))),
      sharePct: Math.round((pnl / totalAbs) * 1000) / 10,
      verdict: pnl > 0 && g.length >= 2 ? "money-maker" : pnl < 0 ? "drain" : "neutral",
    } as Group;
  }).sort((a, b) => b.trades - a.trades);
}

export function computeBreakdown(rt: RoundTrip[]): Breakdown {
  const bySymbol = group(rt, (x) => x.symbol);
  const byAsset = group(rt, (x) => (isCrypto(x.symbol) ? "Crypto" : "Stocks"));
  const byStyle = group(rt, (x) => style(x.holdDays));
  const byWeekday = group(rt, (x) => WD[new Date(x.open).getUTCDay()]);
  const byPnl = [...bySymbol].sort((a, b) => b.pnl - a.pnl);
  const bestStyle = [...byStyle].sort((a, b) => b.pnl - a.pnl)[0];
  const worstStyle = [...byStyle].sort((a, b) => a.pnl - b.pnl)[0];
  return {
    bySymbol, byAsset, byStyle, byWeekday,
    mostUsed: bySymbol[0] ?? null,
    bestEarner: byPnl[0]?.pnl > 0 ? byPnl[0] : null,
    worstDrain: byPnl.at(-1) && byPnl.at(-1)!.pnl < 0 ? byPnl.at(-1)! : null,
    styleInsight: bestStyle
      ? `${bestStyle.key} earns the most (${bestStyle.pnl >= 0 ? "+" : ""}${bestStyle.pnl}).` +
        (worstStyle && worstStyle.pnl < 0 ? ` ${worstStyle.key} loses the most (${worstStyle.pnl}).` : "")
      : "Not enough closed trades yet.",
  };
}

const clamp = (n: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));

export function computeAdvanced(rt: RoundTrip[], m: Metrics, bd: Breakdown, finds: Finding[]): Advanced {
  const sorted = [...rt].sort((a, b) => a.close - b.close);
  const n = sorted.length;
  const wins = sorted.filter((x) => x.pnl > 0), losses = sorted.filter((x) => x.pnl <= 0);
  const rets = sorted.map((x) => (x.sell / x.buy - 1) * 100);
  const payoff = m.avgLoss ? r2(m.avgWin / Math.abs(m.avgLoss)) : null;

  // streaks
  let mw = 0, ml = 0, cw = 0, cl = 0;
  for (const x of sorted) {
    if (x.pnl > 0) { cw++; cl = 0; } else { cl++; cw = 0; }
    mw = Math.max(mw, cw); ml = Math.max(ml, cl);
  }
  const currentStreak = !n ? { type: "none" as const, n: 0 } : cw ? { type: "win" as const, n: cw } : { type: "loss" as const, n: cl };

  // profit concentration
  const grossProfit = sum(wins.map((x) => x.pnl));
  const top3 = sum([...wins].sort((a, b) => b.pnl - a.pnl).slice(0, 3).map((x) => x.pnl));
  const topThreeShare = grossProfit ? Math.round((top3 / grossProfit) * 1000) / 10 : 0;

  // sizing
  const avgCostWin = mean(wins.map((x) => x.cost)), avgCostLoss = mean(losses.map((x) => x.cost));
  const sizing = { avgCostWin: r2(avgCostWin), avgCostLoss: r2(avgCostLoss), biggerLosesMore: losses.length > 0 && wins.length > 0 && avgCostLoss > avgCostWin * 1.25 };

  // significance
  let tStat: number | null = null;
  if (n >= 3) {
    const mu = mean(rets), sd = Math.sqrt(sum(rets.map((r) => (r - mu) ** 2)) / (n - 1));
    tStat = sd ? r2(mu / (sd / Math.sqrt(n))) : null;
  }
  const confidence: Advanced["confidence"] = n < 10 ? "low" : n >= 30 && tStat !== null && Math.abs(tStat) >= 2 ? "high" : "medium";

  // kelly (theoretical; only with a decent sample)
  let kellyPct: number | null = null;
  if (n >= 20 && payoff && tStat !== null && tStat >= 1 && mean(sorted.map((x) => x.pnl)) > 0) {
    const w = m.winRatePct / 100;
    kellyPct = r2(clamp((w - (1 - w) / payoff) * 100, 0, 100));
  }

  // equity + monthly
  let eq = 0;
  const equity = sorted.map((x) => ({ date: new Date(x.close).toISOString().slice(0, 10), value: r2((eq += x.pnl)) }));
  const mm = new Map<string, { pnl: number; trades: number }>();
  for (const x of sorted) {
    const k = new Date(x.close).toISOString().slice(0, 7);
    const c = mm.get(k) ?? { pnl: 0, trades: 0 };
    mm.set(k, { pnl: c.pnl + x.pnl, trades: c.trades + 1 });
  }
  const monthly = [...mm.entries()].map(([month, v]) => ({ month, pnl: r2(v.pnl), trades: v.trades }));

  // score
  const profitability = m.profitFactor === null ? (n ? 100 : 0) : clamp(((m.profitFactor - 0.5) / 1.5) * 100);
  const ddRatio = grossProfit ? Math.abs(m.maxDrawdown) / grossProfit : 1;
  const risk = clamp(0.6 * clamp(((payoff ?? 0) / 2) * 100) + 0.4 * clamp(100 - ddRatio * 100));
  const penalty = sum(finds.map((f) => (f.severity === "high" ? 20 : f.severity === "medium" ? 10 : 0)));
  const discipline = clamp(100 - penalty);
  const posMonths = monthly.length ? monthly.filter((x) => x.pnl > 0).length / monthly.length : 0;
  const consistency = clamp(posMonths * 60 + (100 - topThreeShare) * 0.4);
  const total = Math.round(profitability * 0.3 + risk * 0.25 + discipline * 0.25 + consistency * 0.2);
  const grade = total >= 80 ? "A" : total >= 65 ? "B" : total >= 50 ? "C" : total >= 35 ? "D" : "E";

  // plan
  const fmt = (g: Group) => `${g.key}: ${g.trades} trades, ${g.pnl >= 0 ? "+" : "-"}${inrPlain(g.pnl)}, win ${g.winRatePct}%`;
  const good = (arr: Group[]) => arr.filter((g) => g.pnl > 0 && g.trades >= 2).sort((a, b) => b.pnl - a.pnl);
  const bad = (arr: Group[]) => arr.filter((g) => g.pnl < 0 && g.trades >= 2).sort((a, b) => a.pnl - b.pnl);
  const doMore = [
    ...good(bd.byStyle).slice(0, 1).map((g) => `Trade style ${fmt(g)}`),
    ...good(bd.bySymbol).slice(0, 2).map((g) => fmt(g)),
    ...good(bd.byWeekday).slice(0, 1).map((g) => `Enter on ${fmt(g)}`),
  ];
  const doLess = [
    ...bad(bd.byStyle).slice(0, 1).map((g) => `Trade style ${fmt(g)}`),
    ...bad(bd.bySymbol).slice(0, 2).map((g) => fmt(g)),
    ...bad(bd.byWeekday).slice(0, 1).map((g) => `Entering on ${fmt(g)}`),
  ];
  const stop = [
    ...bd.bySymbol.filter((g) => g.pnl < 0 && g.trades >= 3 && g.winRatePct <= 34).map((g) => `Pause ${fmt(g)}`),
    ...finds.filter((f) => f.severity === "high").slice(0, 3).map((f) => `${f.title}: ${f.action}`),
    ...(sizing.biggerLosesMore ? ["Your losing trades are larger than your winners. Use the same size until your edge is proven."] : []),
  ];

  return {
    expectancy: r2(mean(sorted.map((x) => x.pnl))), expectancyPct: r2(mean(rets)), payoffRatio: payoff, kellyPct,
    largestWin: r2(Math.max(0, ...sorted.map((x) => x.pnl))), largestLoss: r2(Math.min(0, ...sorted.map((x) => x.pnl))),
    maxWinStreak: mw, maxLossStreak: ml, currentStreak, topThreeShare, sizing, tStat, confidence, equity, monthly,
    score: { total, grade, profitability: Math.round(profitability), risk: Math.round(risk), discipline: Math.round(discipline), consistency: Math.round(consistency) },
    plan: { doMore, doLess, stop },
  };
}

const inrPlain = (n: number) => "₹" + Math.abs(Math.round(n)).toLocaleString("en-IN");
