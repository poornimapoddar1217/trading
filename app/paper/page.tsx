"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Card, Field, inr, toneOf, TradeTable, when } from "@/app/components/ui";
import type { TradeStats } from "@/lib/execution";
import type { PaperState } from "@/lib/paper";
import type { Account } from "@/lib/signalTypes";

type View = PaperState & { equity: number; unrealized: number; account: Account; stats: TradeStats };

export default function Paper() {
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [f, setF] = useState({ startCapital: "500000", riskPct: "1", dailyLossLimitPct: "3", maxOpenPositions: "3" });

  async function call(body?: object) {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/paper", body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setV(j);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { call(); }, []);

  const field = (k: keyof typeof f, label: string) => <Field label={label} value={f[k]} onChange={(x) => setF((p) => ({ ...p, [k]: x }))} />;
  const s = v?.stats;
  const any = v && v.open.length + v.pending.length > 0;
  return (
    <main className="wrap">
      <header>
        <h1>Paper trading</h1>
        <p className="muted">Fake money, real rules. No order is ever sent to a broker. Add trades from the <Link href="/signals">setup analyzer</Link>.</p>
      </header>

      <section className="bar">
        <button onClick={() => call({ action: "refresh" })} disabled={busy}>Update prices</button>
        <span className="muted small">Checks every minute since the last update, so stops and targets hit while you were away still count.</span>
      </section>
      {err && <p className="err" role="alert">{err}</p>}

      {v && s && (
        <>
          <section className="grid">
            <Card label="Account value" value={inr(v.equity + v.unrealized)} />
            <Card label="Open P&L" value={inr(v.unrealized)} tone={toneOf(v.unrealized)} />
            <Card label="Today's closed P&L" value={inr(v.account.dailyPnl)} tone={toneOf(v.account.dailyPnl)} />
            <Card label="Closed trades" value={String(s.trades)} />
            <Card label="Win rate" value={s.trades ? `${s.winRatePct.toFixed(0)}%` : "—"} />
            <Card label="Average result" value={s.trades ? `${s.avgR.toFixed(2)}R` : "—"} tone={s.trades ? toneOf(s.avgR) : undefined} />
          </section>
          {s.trades < 30 && <p className="muted small">{s.trades} of 30 closed trades. Do not judge the rules before 30.</p>}

          <h2>Open trades</h2>
          {!any && <p className="muted">None.</p>}
          {any && (
            <div className="tbl scroll"><table>
              <thead><tr><th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Stop</th><th>Target</th><th>Last</th><th>P&L</th><th></th></tr></thead>
              <tbody>
                {v.pending.map((p) => (
                  <tr key={p.id}><td>{p.symbol}</td><td>{p.side > 0 ? "BUY" : "SELL"}</td><td>{p.qty}</td><td className="muted">next price</td><td>{p.stop}</td><td>{p.target}</td><td>—</td><td>waiting to fill</td>
                    <td><button className="ghost sm" disabled={busy} onClick={() => call({ action: "close", id: p.id })}>Cancel</button></td></tr>
                ))}
                {v.open.map((p) => {
                  const pnl = p.side * (p.lastPrice - p.entry) * p.qty;
                  return (
                    <tr key={p.id}><td>{p.symbol}</td><td>{p.side > 0 ? "BUY" : "SELL"}</td><td>{p.qty}</td><td>{p.entry.toFixed(2)}</td><td>{p.stop}</td><td>{p.target}</td><td>{p.lastPrice.toFixed(2)}</td>
                      <td className={toneOf(pnl)}>{inr(pnl)}</td>
                      <td><div className="act">
                        {!p.instrumentKey && <input type="number" step="any" placeholder="Exit price" aria-label={`Exit price for ${p.symbol}`} value={prices[p.id] ?? ""} onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value })} />}
                        <button className="ghost sm" disabled={busy || (!p.instrumentKey && !prices[p.id])} onClick={() => call({ action: "close", id: p.id, price: prices[p.id] })}>Close</button>
                      </div></td></tr>
                  );
                })}
              </tbody>
            </table></div>
          )}

          <h2>Closed trades</h2>
          {v.closed.length ? <TradeTable trades={v.closed} /> : <p className="muted">None yet.</p>}
          {v.cancelled.length > 0 && <p className="muted small">Not filled: {v.cancelled.slice(-5).map((c) => `${c.symbol} ${when(c.t)} (${c.reason.toLowerCase()})`).join("; ")}.</p>}

          <h2>Account rules</h2>
          <p className="muted small">Now: {inr(v.settings.startCapital)} start, {v.settings.riskPct}% risk per trade, {v.settings.dailyLossLimitPct}% daily loss limit, {v.settings.maxOpenPositions} positions at most. Rules stay fixed until you start a new account.</p>
          <section className="form">
            {field("startCapital", "Starting capital")}{field("riskPct", "Risk per trade %")}{field("dailyLossLimitPct", "Daily loss limit %")}{field("maxOpenPositions", "Max positions")}
          </section>
          <button className="ghost" disabled={busy} onClick={() => { if (confirm("Start a new paper account? The current one is saved in the data folder.")) call({ action: "reset", ...f }); }}>Start new account</button>
        </>
      )}
      <footer className="muted">Simulated fills are estimates; real fills can be worse. Educational analysis, not financial advice.</footer>
    </main>
  );
}
