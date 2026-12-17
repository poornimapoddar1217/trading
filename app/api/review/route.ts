import { NextResponse } from "next/server";
import { aiBrief } from "@/lib/advisor";
import { buildFindings, computeAdvanced, computeBreakdown, computeMetrics, matchRoundTrips, normalizeTrades, parseCsvTrades, portfolioView } from "@/lib/analyzer";
import { sampleHoldings, sampleTrades } from "@/lib/sample";
import { fetchHoldings, fetchTrades } from "@/lib/upstox";
import type { Config, Review } from "@/lib/types";

export const dynamic = "force-dynamic";

const cfg = (): Config => ({
  maxTradesPerDay: Number(process.env.MAX_TRADES_PER_DAY ?? 5),
  maxPositionPct: Number(process.env.MAX_POSITION_PCT ?? 25),
  lookbackDays: Number(process.env.LOOKBACK_DAYS ?? 365),
});

// POST { mode: "demo" | "live", cryptoCsv?: string }
export async function POST(req: Request) {
  try {
    const { mode = "demo", cryptoCsv } = await req.json();
    const c = cfg();
    const live = mode === "live";
    let trades = live ? await fetchTrades(c.lookbackDays) : sampleTrades;
    const holdings = live ? await fetchHoldings() : sampleHoldings;
    if (cryptoCsv) trades = [...trades, ...parseCsvTrades(String(cryptoCsv))];

    const norm = normalizeTrades(trades);
    const rt = matchRoundTrips(norm);
    const metrics = computeMetrics(rt);
    const portfolio = portfolioView(holdings);
    const findings = buildFindings(norm, rt, metrics, portfolio, c);
    const breakdown = computeBreakdown(rt);
    const advanced = computeAdvanced(rt, metrics, breakdown, findings);
    const ai = await aiBrief(metrics, portfolio, findings, breakdown, advanced);

    const review: Review = {
      metrics, portfolio, findings, breakdown, advanced, ai,
      source: live ? "upstox" : "demo", generatedAt: new Date().toISOString(),
    };
    return NextResponse.json(review);
  } catch (e: any) {
    return NextResponse.json({ error: e.message ?? "Failed" }, { status: 500 });
  }
}
