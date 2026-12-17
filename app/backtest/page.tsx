"use client";
import { useState } from "react";
import { Card, Field, inr, toneOf, TradeTable } from "@/app/components/ui";
import type { BacktestResult } from "@/lib/backtest";
import { DEFAULT_COSTS } from "@/lib/execution";

type Result = BacktestResult & { synthetic: boolean };
const day = (t: number) => new Date(t).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" });

export default function Backtest() {
  const [f, setF] = useState({
    symbol: "RELIANCE", market: "stocks", instrumentKey: "NSE_EQ|INE002A01018", months: "12", exitAt: "1",
    capital: "500000", riskPct: "1", dailyLossLimitPct: "3",
    costPct: String(DEFAULT_COSTS.costPct), flatFee: String(DEFAULT_COSTS.flatFee), slippagePct: String(DEFAULT_COSTS.slippagePct),
  });
  const [htfCsv, setHtf] = useState(""), [ltfCsv, setLtf] = useState("");
  const [res, setRes] = useState<Result | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const field = (k: keyof typeof f, label: string, type?: string) => (
    <Field label={label} type={type} value={f[k]} onChange={(v) => setF((p) => ({ ...p, [k]: v }))} />
  );

  async function run(mode: "demo" | "upstox" | "csv") {
    setBusy(true); setErr(null); setRes(null);
    try {
      const r = await fetch("/api/backtest", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, mode, ...(mode === "csv" ? { htfCsv, ltfCsv } : {}) }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setRes(j);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const file = (set: (s: string) => void) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const x = e.target.files?.[0]; if (x) set(await x.text());
  };

  const s = res?.stats;
  return (
    <main className="wrap">
      <header>
        <h1>Backtest</h1>
        <p className="muted">Replays the setup analyzer&apos;s rules over past prices, after costs, one candle at a time.</p>
      </header>

      <section className="form">
        {field("symbol", "Symbol", "text")}
        {field("instrumentKey", "Upstox instrument key", "text")}
        <label className="fld"><span>Market</span>
          <select value={f.market} onChange={(e) => setF({ ...f, market: e.target.value })}>
            <option value="stocks">Stocks</option><option value="crypto">Crypto</option><option value="forex">Forex</option></select></label>
        {field("months", "Months to test (1-36)")}
        <label className="fld"><span>Take profit at</span>
          <select value={f.exitAt} onChange={(e) => setF({ ...f, exitAt: e.target.value })}>
            <option value="1">Target 1 (2x risk)</option><option value="2">Target 2 (3x risk)</option></select></label>
        {field("capital", "Capital")}
        {field("riskPct", "Risk per trade %")}
        {field("dailyLossLimitPct", "Daily loss limit %")}
        {field("costPct", "Taxes and charges % per side")}
        {field("flatFee", "Brokerage per order (₹)")}
        {field("slippagePct", "Slippage % per side")}
      </section>

      <section className="bar">
        <button onClick={() => run("upstox")} disabled={busy}>Backtest with Upstox data</button>
        <button className="ghost" onClick={() => run("demo")} disabled={busy}>Run synthetic demo</button>
      </section>
      <section className="bar">
        <label className="file">{htfCsv ? "Higher-timeframe CSV loaded" : "Higher-timeframe CSV"}<input type="file" accept=".csv" hidden onChange={file(setHtf)} /></label>
        <label className="file">{ltfCsv ? "Entry-timeframe CSV loaded" : "Entry-timeframe CSV"}<input type="file" accept=".csv" hidden onChange={file(setLtf)} /></label>
        <button className="ghost" onClick={() => run("csv")} disabled={busy || !htfCsv || !ltfCsv}>Backtest CSVs</button>
        <span className="muted small">CSVs are tested over their full length. Columns: timestamp, open, high, low, close, volume.</span>
      </section>

      {busy && <p className="muted">Testing… a year takes a few seconds.</p>}
      {err && <p className="err" role="alert">{err}</p>}

      {res && s && (
        <>
          {res.synthetic && <p className="err">Synthetic random prices. This shows how the page works and says nothing about real trading.</p>}
          <section className={`verdict ${res.verdict.tone}`}>
            <div><b className="vt">{res.verdict.label}</b><span>{res.symbol} · {day(res.from)} to {day(res.to)} · {res.candlesChecked} candles</span></div>
            <p>{res.verdict.text}</p>
          </section>

          <section className="grid">
            <Card label="Net P&L" value={`${inr(s.netPnl)} (${res.returnPct.toFixed(1)}%)`} tone={toneOf(s.netPnl)} />
            <Card label="Buy and hold" value={`${res.buyHoldPct.toFixed(1)}%`} tone={toneOf(res.buyHoldPct)} />
            <Card label="Trades" value={String(s.trades)} />
            <Card label="Win rate" value={`${s.winRatePct.toFixed(0)}%`} />
            <Card label="Profit factor" value={s.profitFactor?.toFixed(2) ?? "—"} />
            <Card label="Max drawdown" value={`${res.maxDrawdownPct.toFixed(1)}%`} />
            <Card label="Average result" value={`${s.avgR.toFixed(2)}R`} tone={toneOf(s.avgR)} />
            <Card label="Of which costs" value={`-${s.avgCostR.toFixed(2)}R`} />
            <Card label="1st / 2nd half" value={`${res.halves[0].avgR.toFixed(2)}R / ${res.halves[1].avgR.toFixed(2)}R`} />
          </section>
          <p className="muted small">1R is the amount planned to be lost at the stop. Charges totalled {inr(s.costs)}; slippage is already inside the prices.</p>
          {s.avgCostR > 0.3 && <p className="warn">Charges use up {Math.round(s.avgCostR * 100)}% of the planned risk on an average trade. The stops are tight compared with trading costs, so the rules need a much higher win rate to break even.</p>}

          <Curve pts={res.equity} />

          {res.blockedBy.length > 0 && (<>
            <h2>Why it waited</h2>
            <div className="tbl"><table>
              <thead><tr><th>Rule that failed</th><th>Candles</th></tr></thead>
              <tbody>{res.blockedBy.map((b) => <tr key={b.rule}><td>{b.rule}</td><td>{b.count}</td></tr>)}</tbody>
            </table></div>
            <p className="muted small">One candle can fail several rules.{res.cancelled > 0 && ` ${res.cancelled} signals were not filled because the next price had already moved too far, or it was too late in the day to short.`}</p>
          </>)}

          {res.trades.length > 0 && (<><h2>Trades</h2><TradeTable trades={res.trades} /></>)}
        </>
      )}
      <footer className="muted">News and spread are not in historical candles, so those two rules are not tested. Educational analysis, not financial advice.</footer>
    </main>
  );
}

function Curve({ pts }: { pts: { t: number; value: number }[] }) {
  const W = 640, H = 140, v = pts.map((p) => p.value), lo = Math.min(...v), hi = Math.max(...v), span = hi - lo || 1;
  const y = (n: number) => H - 4 - ((n - lo) / span) * (H - 8);
  return (
    <div className="tbl">
      <h3>Account value (low {inr(lo)}, high {inr(hi)})</h3>
      <svg viewBox={`0 0 ${W} ${H}`} className="eq" preserveAspectRatio="none" role="img" aria-label={`Account value from ${inr(v[0])} to ${inr(v[v.length - 1])}`}>
        <line x1="0" x2={W} y1={y(v[0])} y2={y(v[0])} className="zero" />
        <polyline points={pts.map((p, i) => `${(i / (pts.length - 1 || 1)) * W},${y(p.value)}`).join(" ")} fill="none" className="curve" />
      </svg>
    </div>
  );
}
