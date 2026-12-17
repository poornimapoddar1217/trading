"use client";
import Link from "next/link";
import { useState } from "react";
import { Field } from "@/app/components/ui";
import type { SignalResult } from "@/lib/signalTypes";

type Analysis = SignalResult & { mode: string; market: string; instrumentKey?: string; generatedAt: string };

const num = (v: string) => (v === "" ? undefined : Number(v));

export default function Signals() {
  const [f, setF] = useState({
    symbol: "RELIANCE", market: "stocks", instrumentKey: "NSE_EQ|INE002A01018", scenario: "uptrend",
    capital: "500000", riskPct: "1", dailyPnl: "0", dailyLossLimitPct: "3", openPositions: "0",
    maxOpenPositions: "3", consecutiveLosses: "0", minutesToEvent: "", spreadPct: "", useClaude: false, usePaper: false,
  });
  const [htfCsv, setHtf] = useState(""), [ltfCsv, setLtf] = useState("");
  const [res, setRes] = useState<Analysis | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [paper, setPaper] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (k: string, v: string | boolean) => setF((p) => ({ ...p, [k]: v }));

  async function run(mode: "demo" | "upstox" | "csv") {
    setBusy(true); setErr(null); setCopied(false); setPaper(null); setRes(null);
    try {
      const r = await fetch("/api/signal", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode, scenario: f.scenario, symbol: f.symbol, market: f.market, instrumentKey: f.instrumentKey,
          htfCsv, ltfCsv, useClaude: f.useClaude, usePaper: f.usePaper, minutesToEvent: f.minutesToEvent, spreadPct: f.spreadPct,
          account: {
            capital: num(f.capital), riskPct: num(f.riskPct), dailyPnl: num(f.dailyPnl), dailyLossLimitPct: num(f.dailyLossLimitPct),
            openPositions: num(f.openPositions), maxOpenPositions: num(f.maxOpenPositions), consecutiveLosses: num(f.consecutiveLosses),
          },
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setRes(j);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  async function paperTrade() {
    if (!res) return;
    setBusy(true);
    try {
      const { output, mode, market, instrumentKey, generatedAt } = res;
      const r = await fetch("/api/paper", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "open", output, mode, market, instrumentKey, generatedAt }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setPaper({ ok: true, text: mode === "upstox" ? "Order added. It fills at the next market price." : "Paper trade opened." });
    } catch (e: any) { setPaper({ ok: false, text: e.message }); } finally { setBusy(false); }
  }

  const o = res?.output;
  // A plain function, not a component: a component defined here would be recreated on every keystroke and lose focus.
  const field = (k: keyof typeof f, label: string, type = "text") => (
    <Field label={label} type={type} value={String(f[k])} onChange={(v) => set(k, v)} />
  );
  const file = (set: (s: string) => void) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const x = e.target.files?.[0]; if (x) set(await x.text());
  };

  return (
    <main className="wrap">
      <header>
        <h1>Setup analyzer</h1>
        <p className="muted">Risk-first signals. Rules decide; Claude can only confirm or downgrade to WAIT. It never places orders. WAIT is a valid answer.</p>
      </header>

      <section className="form">
        {field("symbol", "Symbol")}
        <label className="fld"><span>Market</span>
          <select value={f.market} onChange={(e) => set("market", e.target.value)}>
            <option value="stocks">Stocks</option><option value="crypto">Crypto</option><option value="forex">Forex</option></select></label>
        {field("capital", "Capital", "number")}
        {field("riskPct", "Risk per trade %", "number")}
        {field("dailyPnl", "Today's P&L", "number")}
        {field("dailyLossLimitPct", "Daily loss limit %", "number")}
        {field("openPositions", "Open positions", "number")}
        {field("maxOpenPositions", "Max positions", "number")}
        {field("consecutiveLosses", "Losses in a row", "number")}
        {field("minutesToEvent", "Minutes to next major event", "number")}
        {field("spreadPct", "Spread %", "number")}
        {field("instrumentKey", "Upstox instrument key")}
      </section>

      <section className="bar">
        <button onClick={() => run("upstox")} disabled={busy}>Analyze with Upstox data</button>
        <select className="sel" value={f.scenario} onChange={(e) => set("scenario", e.target.value)}>
          <option value="uptrend">Demo: uptrend pullback</option><option value="downtrend">Demo: downtrend</option><option value="ranging">Demo: ranging</option></select>
        <button className="ghost" onClick={() => run("demo")} disabled={busy}>Run synthetic demo</button>
        <label className="chk"><input type="checkbox" checked={f.useClaude} onChange={(e) => set("useClaude", e.target.checked)} /> Claude second review</label>
        <label className="chk"><input type="checkbox" checked={f.usePaper} onChange={(e) => set("usePaper", e.target.checked)} /> Use my paper account&apos;s capital, risk and losses</label>
      </section>
      <section className="bar">
        <label className="file">{htfCsv ? "Higher-timeframe CSV loaded" : "Higher-timeframe CSV"}<input type="file" accept=".csv" hidden onChange={file(setHtf)} /></label>
        <label className="file">{ltfCsv ? "Entry-timeframe CSV loaded" : "Entry-timeframe CSV"}<input type="file" accept=".csv" hidden onChange={file(setLtf)} /></label>
        <button className="ghost" onClick={() => run("csv")} disabled={busy || !htfCsv || !ltfCsv}>Analyze CSVs</button>
        <span className="muted small">CSV columns: timestamp, open, high, low, close, volume. Need 210+ higher-timeframe and 80+ entry candles.</span>
      </section>

      {busy && <p className="muted">Analyzing…</p>}
      {err && <p className="err">{err}</p>}

      {o && res && (
        <>
          <section className={`verdict ${o.action.toLowerCase()}`}>
            <div><b>{o.action}</b><span>{o.symbol} · {o.market_regime.replace("_", " ").toLowerCase()}</span></div>
            {o.action !== "WAIT" && (
              <div className="lv">
                <span>Entry <b>{o.entry}</b></span><span>Stop <b>{o.stop_loss}</b></span>
                <span>Targets <b>{o.targets.join(" / ")}</b></span><span>R:R <b>1:{o.risk_reward}</b></span>
                <span>Size <b>{o.position_size}</b></span><span>Risk <b>{o.risk_amount}</b></span><span>Confidence <b>{o.confidence}</b></span>
              </div>
            )}
          </section>
          <p>{o.reasoning}</p>
          {o.action !== "WAIT" && <p className="muted">Invalidation: {o.invalidation}</p>}
          {res.llmNote && <p className="muted small">{res.llmNote}</p>}
          {res.reviewedBy === "rules+claude" && <p className="muted small">Second review by Claude applied.</p>}

          {o.action !== "WAIT" && res.mode !== "demo" && (
            <div className="bar">
              <button onClick={paperTrade} disabled={busy || paper?.ok}>Paper trade this</button>
              {paper && <span className={paper.ok ? "good" : "err"} role="status">{paper.text} {paper.ok && <Link href="/paper">View paper account</Link>}</span>}
            </div>
          )}

          <h2>No-trade checklist</h2>
          <ul className="finds">
            {res.checklist.map((c, i) => (
              <li key={i} className={c.pass ? "low" : "high"}>
                <span className="tag">{c.pass ? "pass" : "fail"}</span>
                <div><strong>{c.rule}</strong><p>{c.detail}</p></div>
              </li>
            ))}
          </ul>

          {o.confluences.length > 0 && (<><h2>Confluences ({o.confluences.length})</h2>
            <ul>{o.confluences.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}
          {o.warnings.length > 0 && (<><h2>Warnings</h2><ul>{o.warnings.map((c, i) => <li key={i}>{c}</li>)}</ul></>)}

          <h2>Strict JSON</h2>
          <button className="ghost" onClick={() => { navigator.clipboard.writeText(JSON.stringify(o, null, 2)); setCopied(true); }}>{copied ? "Copied" : "Copy JSON"}</button>
          <pre className="json">{JSON.stringify(o, null, 2)}</pre>
        </>
      )}
      <footer className="muted">Educational analysis, not financial advice. Demo data is synthetic.</footer>
    </main>
  );
}
