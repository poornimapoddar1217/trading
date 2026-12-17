/**
 * Claude as a second reviewer. It can only AGREE or downgrade to WAIT.
 * It can never create a trade, change a price, or raise size: numbers always come from the rule engine.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { SignalOutput, SignalResult } from "./signalTypes";

export const SYSTEM_PROMPT = `ROLE
You are a disciplined, risk-first trading analyst agent. Your goal is to find high-probability setups and protect capital. Capital preservation comes before profit. You never guarantee profits and you never chase trades.

PROCESS: 1) market regime on the higher timeframe, 2) trend and structure, 3) require at least 3 confluences, 4) reject if risk:reward is below 1:2, 5) size = (capital * risk%) / (entry - stop), 6) run the NO-TRADE checklist.

NO-TRADE (action WAIT): unclear regime or mid-range; against higher-timeframe trend; major news within 30 minutes; unusually low volume or high spread; daily loss limit or max positions reached; fewer than 3 confluences; risk:reward below 1:2.

HARD RULES: never exceed the risk per trade; every trade has a stop and a target; never average down; never widen a stop; after 3 consecutive losses recommend stopping for the day; if data is missing or inconsistent say so and WAIT; never invent prices, indicators or news.

YOUR JOB HERE: a rules engine already computed the setup below. Review it critically. You may only confirm it or downgrade it to WAIT. Do not change any number. Reply with strict JSON only:
{"verdict":"CONFIRM"|"WAIT","reasoning":"short and objective","warnings":["..."]}`;

export async function reviewWithClaude(res: SignalResult): Promise<SignalResult> {
  if (!process.env.ANTHROPIC_API_KEY) return { ...res, llmNote: "Claude review skipped: ANTHROPIC_API_KEY not set." };
  // Nothing to review (or nothing to downgrade) when the rules already say WAIT.
  if (res.output.action === "WAIT") return { ...res, llmNote: "Rules already say WAIT; Claude cannot override a WAIT." };
  try {
    const client = new Anthropic();
    const msg = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 500,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ setup: res.output, checklist: res.checklist, indicators: res.snapshot }) }],
    });
    const b = msg.content[0];
    const text = b.type === "text" ? b.text : "";
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const verdict = json.verdict === "CONFIRM" ? "CONFIRM" : "WAIT"; // anything unclear defaults to WAIT
    const extra: string[] = Array.isArray(json.warnings) ? json.warnings.map(String).slice(0, 5) : [];
    let out: SignalOutput = { ...res.output, warnings: [...res.output.warnings, ...extra] };
    if (verdict === "WAIT") {
      out = {
        ...out, action: "WAIT", entry: 0, stop_loss: 0, targets: [0, 0], risk_reward: 0,
        position_size: 0, risk_amount: 0, confidence: 0,
        reasoning: `WAIT (second review): ${String(json.reasoning ?? "reviewer declined the setup")}`,
        invalidation: "No position proposed.",
      };
    } else {
      out.reasoning = `${out.reasoning} Review: ${String(json.reasoning ?? "confirmed")}`;
    }
    return { ...res, output: out, reviewedBy: "rules+claude" };
  } catch (e: any) {
    // If the review fails, stay safe: keep the rules result but say so.
    return { ...res, llmNote: `Claude review unavailable: ${e.message}` };
  }
}
