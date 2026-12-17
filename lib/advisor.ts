import Anthropic from "@anthropic-ai/sdk";
import type { Advanced, Breakdown, Finding, Metrics, PortfolioView } from "./types";

const PROMPT = `You are a cautious trading-review assistant for a retail investor in India (stocks and crypto).
You get computed metrics and rule-based findings from their trade history. Write a short daily briefing:
1. A 2-sentence overall assessment.
2. The top 3 actions in priority order, each with a concrete rule they can follow.
3. One behavioural pattern to watch.
Do NOT predict prices, recommend specific new stocks/coins, or promise returns.
This is educational analysis, not financial advice. Under 200 words.

DATA:
`;

export async function aiBrief(metrics: Metrics, portfolio: PortfolioView, findings: Finding[], breakdown?: Breakdown, advanced?: Advanced): Promise<string | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try {
    const client = new Anthropic();
    const msg = await client.messages.create({
      model: process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 600,
      messages: [{ role: "user", content: PROMPT + JSON.stringify({ metrics, portfolio, findings, breakdown, advanced: advanced && { ...advanced, equity: undefined } }, null, 1) }],
    });
    const b = msg.content[0];
    return b.type === "text" ? b.text : null;
  } catch (e: any) {
    return `(AI briefing unavailable: ${e.message})`;
  }
}
