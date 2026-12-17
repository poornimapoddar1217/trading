import type { Holding, Trade } from "./types";

export const sampleTrades: Trade[] = [
  ["2026-09-01", "RELIANCE", "BUY", 10, 2400], ["2026-09-10", "RELIANCE", "SELL", 10, 2460],
  ["2026-09-02", "TCS", "BUY", 5, 3800], ["2026-10-25", "TCS", "SELL", 5, 3500],
  ["2026-09-05", "INFY", "BUY", 20, 1500], ["2026-09-06", "INFY", "SELL", 20, 1460],
  ["2026-09-07", "INFY", "BUY", 40, 1450], ["2026-09-20", "INFY", "SELL", 40, 1380],
  ["2026-10-01", "HDFCBANK", "BUY", 15, 1600], ["2026-10-03", "HDFCBANK", "SELL", 15, 1630],
  ["2026-10-05", "SBIN", "BUY", 50, 800], ["2026-11-20", "SBIN", "SELL", 50, 730],
  ["2026-11-01", "BTC", "BUY", 0.05, 5500000], ["2026-11-12", "BTC", "SELL", 0.05, 5800000],
  ["2026-11-02", "ITC", "BUY", 100, 430], ["2026-11-03", "ITC", "SELL", 100, 420],
  ["2026-11-03", "ITC", "BUY", 200, 418], ["2026-11-05", "ITC", "SELL", 200, 405],
].map(([date, symbol, side, qty, price]) => ({ date, symbol, side, qty, price }) as Trade);

export const sampleHoldings: Holding[] = [
  { symbol: "WIPRO", qty: 200, avg_price: 520, ltp: 380 },
  { symbol: "ADANIENT", qty: 30, avg_price: 3100, ltp: 3400 },
  { symbol: "TATAMOTORS", qty: 150, avg_price: 650, ltp: 980 },
  { symbol: "HDFCBANK", qty: 100, avg_price: 1600, ltp: 1650 },
];
