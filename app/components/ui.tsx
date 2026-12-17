import type { ClosedTrade } from "@/lib/execution";

export const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
export const when = (t: number) => new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
export const toneOf = (n: number) => (n >= 0 ? "good" : "bad");

export function Card({ label, value, tone }: { label: string; value: string; tone?: "good" | "bad" }) {
  return (
    <div className="card">
      <span className="muted">{label}</span>
      <b className={tone}>{value}</b>
    </div>
  );
}

export function Field({ label, value, onChange, type = "number" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  return (
    <label className="fld"><span>{label}</span>
      <input type={type} step="any" value={value} onChange={(e) => onChange(e.target.value)} /></label>
  );
}

/** Closed simulated trades, newest first. */
export function TradeTable({ trades }: { trades: ClosedTrade[] }) {
  return (
    <div className="tbl scroll">
      <table>
        <thead><tr><th>Closed</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Why</th><th>Net P&L</th><th>R</th></tr></thead>
        <tbody>{[...trades].reverse().map((t, i) => (
          <tr key={i}>
            <td>{when(t.closedAt)}</td><td>{t.symbol}</td><td>{t.action}</td><td>{t.qty}</td><td>{t.entry.toFixed(2)}</td><td>{t.exit.toFixed(2)}</td>
            <td>{t.reason}</td><td className={toneOf(t.pnl)}>{inr(t.pnl)}</td><td className={toneOf(t.r)}>{t.r.toFixed(2)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
