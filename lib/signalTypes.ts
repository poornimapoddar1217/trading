export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type Market = "stocks" | "forex" | "crypto";

export type Account = {
  capital: number;
  riskPct: number;            // risk per trade, %
  dailyPnl: number;           // today's realized P&L in account currency
  dailyLossLimitPct: number;  // % of capital
  openPositions: number;
  maxOpenPositions: number;
  consecutiveLosses: number;
  openSymbols?: string[];
};

export type SignalInput = {
  symbol: string;
  market: Market;
  htf: Candle[];              // higher timeframe, oldest first (e.g. daily)
  ltf: Candle[];              // entry timeframe, oldest first (e.g. 30 minute)
  htfLabel?: string;
  ltfLabel?: string;
  account: Account;
  minutesToEvent?: number | null; // minutes until next major news/event
  spreadPct?: number | null;      // current spread as % of price
  maxSpreadPct?: number;
};

export type Regime = "TRENDING_UP" | "TRENDING_DOWN" | "RANGING" | "HIGH_VOLATILITY" | "UNKNOWN";

/** Strict output format. */
export type SignalOutput = {
  symbol: string;
  market_regime: Regime;
  action: "BUY" | "SELL" | "WAIT";
  entry: number;
  stop_loss: number;
  targets: number[];
  risk_reward: number;
  position_size: number;
  risk_amount: number;
  confidence: number;
  confluences: string[];
  reasoning: string;
  invalidation: string;
  warnings: string[];
};

export type Check = { rule: string; pass: boolean; detail: string };

export type SignalResult = {
  output: SignalOutput;
  checklist: Check[];
  snapshot: Record<string, unknown>;
  reviewedBy: "rules" | "rules+claude";
  llmNote?: string;
};
