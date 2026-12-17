"use client";
import { useState } from "react";
import { Card, inr } from "@/app/components/ui";
import type { Advanced, Group, Review } from "@/lib/types";

export default function Home() {
  const [review, setReview] = useState<Review | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [csv, setCsv] = useState<string>("");
  const [csvName, setCsvName] = useState("");

  async function run(mode: "demo" | "live") {
    setLoading(true); setError(null);
    try {
      const res = await fetch("/api/review", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, cryptoCsv: csv || undefined }),
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error);
      setReview(j);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const m = review?.metrics;
  return (
    <main className="wrap">
      <header>
        <h1>Trading Review Agent</h1>
        <p className="muted">Read-only. It reviews your trades and suggests actions. It cannot place orders.</p>
      </header>

      <section className="bar">
        <button onClick={() => run("live")} disabled={loading}>Review my Upstox account</button>
        <button className="ghost" onClick={() => run("demo")} disabled={loading}>Try demo data</button>
        <label className="file">
          {csvName || "Add crypto CSV (date,symbol,side,qty,price)"}
          <input type="file" accept=".csv" hidden onChange={async (e) => {
            const f = e.target.files?.[0];
            if (f) { setCsv(await f.text()); setCsvName(f.name); }
          }} />
        </label>
      </section>

      {loading && <p className="muted">Analyzing…</p>}
      {error && <p className="err">{error}</p>}

      {review && m && (
        <>
          <p className="muted">
            Source: {review.source} · {new Date(review.generatedAt).toLocaleString("en-IN")}
          </p>

          <section className="grid">
            <Card label="Realized P&L" value={inr(m.totalPnl)} tone={m.totalPnl >= 0 ? "good" : "bad"} />
            <Card label="Win rate" value={`${m.winRatePct}%`} />
            <Card label="Profit factor" value={m.profitFactor?.toString() ?? "—"} />
            <Card label="Max drawdown" value={inr(m.maxDrawdown)} tone="bad" />
            <Card label="Closed trades" value={String(m.closedTrades)} />
            <Card label="Portfolio value" value={inr(review.portfolio.totalValue)} />
          </section>

          <Advanced a={review.advanced} />

          <h2>What is working</h2>
          <section className="grid">
            <Card label="Most traded" value={review.breakdown.mostUsed ? `${review.breakdown.mostUsed.key} (${review.breakdown.mostUsed.trades})` : "—"} />
            <Card label="Best earner" value={review.breakdown.bestEarner ? `${review.breakdown.bestEarner.key} ${inr(review.breakdown.bestEarner.pnl)}` : "—"} tone="good" />
            <Card label="Biggest drain" value={review.breakdown.worstDrain ? `${review.breakdown.worstDrain.key} ${inr(review.breakdown.worstDrain.pnl)}` : "—"} tone="bad" />
          </section>
          <p className="muted">{review.breakdown.styleInsight}</p>
          <Table title="By stock / coin" rows={review.breakdown.bySymbol} />
          <Table title="Stocks vs crypto" rows={review.breakdown.byAsset} />
          <Table title="Trade style (holding time)" rows={review.breakdown.byStyle} />
          <Table title="Entry day" rows={review.breakdown.byWeekday} />

          <h2>What to fix</h2>
          {review.findings.length === 0 && <p className="muted">Nothing flagged.</p>}
          <ul className="finds">
            {review.findings.map((f, i) => (
              <li key={i} className={f.severity}>
                <span className="tag">{f.severity}</span>
                <div>
                  <strong>{f.title}</strong>
                  <p>{f.why}</p>
                  <p className="action">→ {f.action}</p>
                </div>
              </li>
            ))}
          </ul>

          {review.ai && (
            <>
              <h2>AI briefing</h2>
              <div className="ai">{review.ai}</div>
            </>
          )}
        </>
      )}

      <footer className="muted">Educational analysis, not financial advice.</footer>
    </main>
  );
}

function Table({ title, rows }: { title: string; rows: Group[] }) {
  if (!rows.length) return null;
  const max = Math.max(...rows.map((r) => Math.abs(r.pnl)), 1);
  return (
    <div className="tbl">
      <h3>{title}</h3>
      <table>
        <thead><tr><th>Name</th><th>Trades</th><th>Win %</th><th>Avg return</th><th>P&L</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key}>
              <td>{r.key}</td><td>{r.trades}</td><td>{r.winRatePct}%</td><td>{r.avgReturnPct}%</td>
              <td className={r.pnl >= 0 ? "good" : "bad"}>{inr(r.pnl)}</td>
              <td className="barcell"><span className={`bar2 ${r.pnl >= 0 ? "g" : "r"}`} style={{ width: `${(Math.abs(r.pnl) / max) * 100}%` }} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const bar = (v: number) => (v >= 65 ? "g" : v >= 40 ? "y" : "r");

function Advanced({ a }: { a: Advanced }) {
  const pts = a.equity;
  const W = 640, H = 140;
  const vals = pts.map((p) => p.value), lo = Math.min(0, ...vals), hi = Math.max(0, ...vals), span = hi - lo || 1;
  const x = (i: number) => (pts.length < 2 ? W / 2 : (i / (pts.length - 1)) * W);
  const y = (v: number) => H - ((v - lo) / span) * H;
  const line = pts.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  const comps: [string, number][] = [["Profitability", a.score.profitability], ["Risk control", a.score.risk], ["Discipline", a.score.discipline], ["Consistency", a.score.consistency]];
  return (
    <>
      <h2>Trader score</h2>
      <section className="score">
        <div className="big"><b>{a.score.total}</b><span>/100 · grade {a.score.grade}</span>
          <small className="muted">Confidence: {a.confidence}{a.confidence === "low" ? " (fewer than 10 closed trades)" : ""}</small></div>
        <div className="comps">
          {comps.map(([k, v]) => (
            <div key={k}><span>{k}</span><div className="track"><i className={`fill ${bar(v)}`} style={{ width: `${v}%` }} /></div><em>{v}</em></div>
          ))}
        </div>
      </section>

      <section className="grid">
        <Card label="Expectancy / trade" value={inr(a.expectancy)} tone={a.expectancy >= 0 ? "good" : "bad"} />
        <Card label="Payoff ratio" value={a.payoffRatio?.toString() ?? "—"} />
        <Card label="Best / worst trade" value={`${inr(a.largestWin)} / ${inr(a.largestLoss)}`} />
        <Card label="Win / loss streak" value={`${a.maxWinStreak} / ${a.maxLossStreak}`} />
        <Card label="Top 3 trades = profit" value={`${a.topThreeShare}%`} />
        <Card label="Kelly (theory)" value={a.kellyPct === null ? "need 20+ trades" : `${a.kellyPct}%`} />
      </section>

      {pts.length > 0 && (
        <div className="tbl">
          <h3>Equity curve (cumulative realized P&L)</h3>
          <svg viewBox={`0 0 ${W} ${H}`} className="eq" preserveAspectRatio="none">
            <line x1="0" x2={W} y1={y(0)} y2={y(0)} className="zero" />
            <polyline points={line} fill="none" className="curve" />
          </svg>
        </div>
      )}

      {a.monthly.length > 0 && (
        <div className="tbl">
          <h3>Monthly P&L</h3>
          <table>
            <thead><tr><th>Month</th><th>Trades</th><th>P&L</th></tr></thead>
            <tbody>{a.monthly.map((m) => (
              <tr key={m.month}><td>{m.month}</td><td>{m.trades}</td><td className={m.pnl >= 0 ? "good" : "bad"}>{inr(m.pnl)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <h2>Action plan</h2>
      <section className="plan">
        <Plan title="Do more" tone="g" items={a.plan.doMore} />
        <Plan title="Do less" tone="y" items={a.plan.doLess} />
        <Plan title="Stop / fix" tone="r" items={a.plan.stop} />
      </section>
      <p className="muted small">Based on {a.equity.length} closed trades. Groups with fewer than 2 trades are ignored. Small samples can mislead.</p>
    </>
  );
}

function Plan({ title, tone, items }: { title: string; tone: string; items: string[] }) {
  return (
    <div className={`pl ${tone}`}>
      <h3>{title}</h3>
      {items.length ? <ul>{items.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="muted">Not enough data yet.</p>}
    </div>
  );
}
