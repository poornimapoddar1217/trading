# Trading Review Agent (Next.js) - Phase 2: review, backtest, paper trade

Reviews your Upstox trades and holdings, flags costly habits, and shows prioritized actions.
No code here can place a real order.

## Run
    npm install
    cp .env.example .env.local
    npm run dev          # http://localhost:3000
    npm test             # fill rules, no look-ahead, risk gates

Click "Try demo data" first. For live mode set `UPSTOX_ACCESS_TOKEN` (developer app at
account.upstox.com/developer/apps; the token expires daily around 3:30 AM). `ANTHROPIC_API_KEY`
is optional and adds an AI briefing. Keys stay server-side in the API route.

## Crypto
Upstox has no crypto. Upload a CSV with `date,symbol,side,qty,price` in the page.

## Pages
- `/` reviews past trades
- `/signals` gives BUY, SELL or WAIT for one symbol
- `/backtest` replays those rules over past prices, after costs
- `/paper` is a fake-money account with enforced risk limits, saved in `data/paper.json`

## Roadmap
3. Approve-by-tap proposals  4. Capped auto mode with hard risk limits
Check SEBI and Upstox algo-trading rules before Phase 3.

Educational analysis, not financial advice.
