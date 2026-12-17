import { NextResponse } from "next/server";
import { runBacktest } from "@/lib/backtest";
import { demoHistory, fetchEngineCandles, parseCandlesCsv } from "@/lib/candles";
import { DEFAULT_COSTS } from "@/lib/execution";
import type { Candle, Market } from "@/lib/signalTypes";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;
const WARMUP_DAYS = 45; // calendar days of 30-minute candles that fill the engine's 260-candle window

// POST { mode: "demo"|"upstox"|"csv", symbol, market, instrumentKey?, months?, htfCsv?, ltfCsv?,
//        capital, riskPct, dailyLossLimitPct, costPct, flatFee, slippagePct, exitAt: 1|2 }
export async function POST(req: Request) {
  try {
    const b = await req.json();
    const num = (v: unknown, d: number, name: string) => {
      const n = v === "" || v == null ? d : Number(v);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be zero or more.`);
      return n;
    };
    const months = num(b.months, 12, "Months");
    if (months < 1 || months > 36) throw new Error("Months must be between 1 and 36.");
    const days = Math.round(months * 30.5);

    let data: { htf: Candle[]; ltf: Candle[] }, from: number | undefined;
    if (b.mode === "demo") {
      data = demoHistory(days + 330);
      from = Date.now() - days * DAY;
    } else if (b.mode === "upstox") {
      if (!b.instrumentKey) throw new Error("Instrument key is required, for example NSE_EQ|INE002A01018.");
      data = await fetchEngineCandles(String(b.instrumentKey), days + WARMUP_DAYS);
      from = Date.now() - days * DAY;
    } else if (b.mode === "csv") {
      if (!b.htfCsv || !b.ltfCsv) throw new Error("Upload both CSV files.");
      data = { htf: parseCandlesCsv(String(b.htfCsv)), ltf: parseCandlesCsv(String(b.ltfCsv)) };
    } else throw new Error("Unknown mode.");

    const market: Market = b.market === "crypto" || b.market === "forex" ? b.market : "stocks";
    const result = runBacktest({
      symbol: b.mode === "demo" ? "DEMO" : String(b.symbol || "SYMBOL").toUpperCase(), market, ...data, from,
      capital: num(b.capital, 500000, "Capital"), riskPct: num(b.riskPct, 1, "Risk per trade"),
      dailyLossLimitPct: num(b.dailyLossLimitPct, 3, "Daily loss limit"),
      costs: {
        costPct: num(b.costPct, DEFAULT_COSTS.costPct, "Cost"), flatFee: num(b.flatFee, DEFAULT_COSTS.flatFee, "Brokerage"),
        slippagePct: num(b.slippagePct, DEFAULT_COSTS.slippagePct, "Slippage"),
      },
      exitAt: Number(b.exitAt) === 2 ? 2 : 1,
    });
    return NextResponse.json({ ...result, synthetic: b.mode === "demo" });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? "Failed" }, { status: 400 });
  }
}
