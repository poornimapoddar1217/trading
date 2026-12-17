import { NextResponse } from "next/server";
import { demoCandles, fetchEngineCandles, parseCandlesCsv } from "@/lib/candles";
import { reviewWithClaude } from "@/lib/llmReview";
import { paperAccount } from "@/lib/paper";
import { updatePaper } from "@/lib/paperStore";
import { analyzeSetup, HTF_BARS, LTF_BARS } from "@/lib/signal";
import type { Account, Candle, Market } from "@/lib/signalTypes";

export const dynamic = "force-dynamic";

// POST {
//   mode: "demo" | "upstox" | "csv", scenario?: "uptrend"|"ranging"|"downtrend",
//   symbol, market, instrumentKey?, htfCsv?, ltfCsv?, account, minutesToEvent?, spreadPct?, useClaude?,
//   usePaper? (take the account numbers from the paper account instead of `account`)
// }
export async function POST(req: Request) {
  try {
    const b = await req.json();
    const mode: string = b.mode ?? "demo";
    const symbol = String(b.symbol || "DEMO").toUpperCase();
    const market: Market = ["stocks", "forex", "crypto"].includes(b.market) ? b.market : "stocks";
    let htf: Candle[] = [], ltf: Candle[] = [];

    if (mode === "demo") ({ htf, ltf } = demoCandles(b.scenario ?? "uptrend"));
    else if (mode === "upstox") {
      if (!b.instrumentKey) throw new Error("Instrument key is required, for example NSE_EQ|INE002A01018.");
      ({ htf, ltf } = await fetchEngineCandles(String(b.instrumentKey), 45));
    } else if (mode === "csv") {
      if (!b.htfCsv || !b.ltfCsv) throw new Error("Upload both the higher-timeframe and entry-timeframe CSV files.");
      htf = parseCandlesCsv(String(b.htfCsv));
      ltf = parseCandlesCsv(String(b.ltfCsv));
    } else throw new Error("Unknown mode.");

    const a = b.account ?? {};
    const account: Account = b.usePaper ? paperAccount(await updatePaper(), Date.now()) : {
      capital: Number(a.capital), riskPct: Number(a.riskPct ?? 1), dailyPnl: Number(a.dailyPnl ?? 0),
      dailyLossLimitPct: Number(a.dailyLossLimitPct ?? 3), openPositions: Number(a.openPositions ?? 0),
      maxOpenPositions: Number(a.maxOpenPositions ?? 3), consecutiveLosses: Number(a.consecutiveLosses ?? 0),
      openSymbols: Array.isArray(a.openSymbols) ? a.openSymbols : [],
    };

    let res = analyzeSetup({
      symbol, market, htf: htf.slice(-HTF_BARS), ltf: ltf.slice(-LTF_BARS), account,
      minutesToEvent: b.minutesToEvent === "" || b.minutesToEvent == null ? null : Number(b.minutesToEvent),
      spreadPct: b.spreadPct === "" || b.spreadPct == null ? null : Number(b.spreadPct),
    });
    if (mode === "demo") res.output.warnings.unshift("SYNTHETIC demo data, not real market prices. Do not trade on it.");
    if (b.useClaude) res = await reviewWithClaude(res);
    return NextResponse.json({ ...res, mode, market, instrumentKey: b.instrumentKey, generatedAt: new Date().toISOString() });
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? "Failed" }, { status: 500 });
  }
}
