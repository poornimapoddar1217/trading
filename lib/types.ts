export type Trade = { date: string; symbol: string; side: "BUY" | "SELL"; qty: number; price: number };
export type Holding = { symbol: string; qty: number; avg_price: number; ltp: number };

export type RoundTrip = {
  symbol: string; qty: number; buy: number; sell: number;
  open: number; close: number; pnl: number; holdDays: number; cost: number;
};

export type Metrics = {
  closedTrades: number; totalPnl: number; winRatePct: number; avgWin: number; avgLoss: number;
  profitFactor: number | null; maxDrawdown: number; avgHoldWinners: number; avgHoldLosers: number;
};

export type PortfolioView = {
  positions: number; totalValue: number;
  topHolding: { symbol: string; weightPct: number } | null;
  deepLosers: { symbol: string; pnlPct: number; weightPct: number }[];
  bigWinners: { symbol: string; pnlPct: number; weightPct: number }[];
};

export type Finding = { severity: "high" | "medium" | "low"; title: string; why: string; action: string };

export type Group = {
  key: string; trades: number; pnl: number; winRatePct: number; avgReturnPct: number;
  sharePct: number; verdict: "money-maker" | "drain" | "neutral";
};
export type Breakdown = {
  bySymbol: Group[]; byAsset: Group[]; byStyle: Group[]; byWeekday: Group[];
  mostUsed: Group | null; bestEarner: Group | null; worstDrain: Group | null;
  styleInsight: string;
};

export type Advanced = {
  expectancy: number; expectancyPct: number; payoffRatio: number | null; kellyPct: number | null;
  largestWin: number; largestLoss: number;
  maxWinStreak: number; maxLossStreak: number; currentStreak: { type: "win" | "loss" | "none"; n: number };
  topThreeShare: number;
  sizing: { avgCostWin: number; avgCostLoss: number; biggerLosesMore: boolean };
  tStat: number | null; confidence: "low" | "medium" | "high";
  equity: { date: string; value: number }[];
  monthly: { month: string; pnl: number; trades: number }[];
  score: { total: number; grade: string; profitability: number; risk: number; discipline: number; consistency: number };
  plan: { doMore: string[]; doLess: string[]; stop: string[] };
};

export type Review = {
  advanced: Advanced;
  breakdown: Breakdown;
  metrics: Metrics; portfolio: PortfolioView; findings: Finding[];
  ai: string | null; source: "demo" | "upstox"; generatedAt: string;
};

export type Config = { maxTradesPerDay: number; maxPositionPct: number; lookbackDays: number };
