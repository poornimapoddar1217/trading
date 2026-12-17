// Read-only Upstox connector. No order-placing code exists here on purpose.
import type { Holding, Trade } from "./types";

const BASE = "https://api.upstox.com/v2";

async function get(path: string, params: Record<string, string | number> = {}) {
  const token = process.env.UPSTOX_ACCESS_TOKEN;
  if (!token) throw new Error("UPSTOX_ACCESS_TOKEN is not set (see README).");
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  const res = await fetch(`${BASE}${path}?${qs}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Upstox ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()).data ?? [];
}

export async function fetchHoldings(): Promise<Holding[]> {
  const d = await get("/portfolio/long-term-holdings");
  return d.map((h: any) => ({
    symbol: h.trading_symbol, qty: h.quantity ?? 0, avg_price: h.average_price ?? 0, ltp: h.last_price ?? 0,
  }));
}

export async function fetchTrades(days: number): Promise<Trade[]> {
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const end = new Date(), start = new Date(Date.now() - days * 86_400_000);
  const rows: Trade[] = [];
  for (let page = 1; ; page++) {
    const d = await get("/charges/historical-trades", {
      start_date: fmt(start), end_date: fmt(end), segment: "EQ", page_number: page, page_size: 500,
    });
    rows.push(...d.map((x: any) => ({
      date: x.trade_date, symbol: x.scrip_name,
      side: String(x.transaction_type).toUpperCase().startsWith("B") ? "BUY" : "SELL",
      qty: Number(x.quantity), price: Number(x.price),
    })));
    if (d.length < 500) break;
  }
  return rows;
}
