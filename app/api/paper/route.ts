import { NextResponse } from "next/server";
import { DEFAULT_COSTS, tradeStats } from "@/lib/execution";
import { closeManually, equity, paperAccount, placeOrder } from "@/lib/paper";
import type { PaperState } from "@/lib/paper";
import { readPaper, resetPaper, updatePaper } from "@/lib/paperStore";

export const dynamic = "force-dynamic";

const SIGNAL_MAX_AGE = 30 * 60_000;

const view = (s: PaperState) => NextResponse.json({
  ...s, equity: equity(s), account: paperAccount(s, Date.now()), stats: tradeStats(s.closed),
  unrealized: s.open.reduce((a, p) => a + p.side * (p.lastPrice - p.entry) * p.qty, 0),
});
const fail = (e: any) => NextResponse.json({ error: e.message ?? "Failed" }, { status: 400 });

export async function GET() {
  try { return view(await readPaper()); } catch (e) { return fail(e); }
}

// POST { action: "refresh" } | { action: "open", mode, market, instrumentKey?, generatedAt, output }
//    | { action: "close", id, price? } | { action: "reset", startCapital, riskPct, dailyLossLimitPct, maxOpenPositions }
export async function POST(req: Request) {
  try {
    const b = await req.json();
    if (b.action === "refresh") return view(await updatePaper());
    if (b.action === "open") {
      if (b.mode !== "upstox" && b.mode !== "csv") throw new Error("Synthetic demo signals cannot be paper traded; they would spoil your track record.");
      const instrumentKey = b.mode === "upstox" ? String(b.instrumentKey || "") : null;
      if (instrumentKey === "") throw new Error("Instrument key is required.");
      if (!(Date.now() - new Date(b.generatedAt).getTime() < SIGNAL_MAX_AGE)) throw new Error("This signal is over 30 minutes old. Analyze again first.");
      const market = b.market === "crypto" || b.market === "forex" ? b.market : "stocks";
      return view(await updatePaper((s) => placeOrder(s, { output: b.output ?? {}, market, instrumentKey }, Date.now())));
    }
    if (b.action === "close") {
      const price = b.price === "" || b.price == null ? null : Number(b.price);
      return view(await updatePaper((s) => closeManually(s, String(b.id), price, Date.now())));
    }
    if (b.action === "reset") {
      const s = {
        startCapital: Number(b.startCapital), riskPct: Number(b.riskPct),
        dailyLossLimitPct: Number(b.dailyLossLimitPct), maxOpenPositions: Number(b.maxOpenPositions), costs: DEFAULT_COSTS,
      };
      if (!(s.startCapital > 0 && Number.isFinite(s.startCapital))) throw new Error("Starting capital must be positive.");
      if (!(s.riskPct > 0 && s.riskPct <= 5)) throw new Error("Risk per trade must be above 0 and at most 5%.");
      if (!(s.dailyLossLimitPct > 0 && s.dailyLossLimitPct <= 100)) throw new Error("Daily loss limit must be above 0 and at most 100%.");
      if (!(Number.isInteger(s.maxOpenPositions) && s.maxOpenPositions > 0)) throw new Error("Max positions must be a whole number above 0.");
      return view(await resetPaper(s));
    }
    throw new Error("Unknown action.");
  } catch (e) { return fail(e); }
}
