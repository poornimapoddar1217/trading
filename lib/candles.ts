import type { Candle } from "./signalTypes";
import { istDay, nseClose } from "./time";

/** Parse CSV with columns: timestamp|date|time, open, high, low, close, volume (any order, any case). */
export function parseCandlesCsv(text: string): Candle[] {
  const [head, ...rows] = text.trim().split(/\r?\n/);
  const cols = head.split(",").map((c) => c.trim().toLowerCase());
  const ix = (...names: string[]) => cols.findIndex((c) => names.includes(c));
  const it = ix("timestamp", "date", "time", "datetime"), io = ix("open", "o"), ih = ix("high", "h"),
    il = ix("low", "l"), ic = ix("close", "c"), iv = ix("volume", "vol", "v");
  if ([it, io, ih, il, ic].some((i) => i < 0)) throw new Error("CSV needs columns: timestamp, open, high, low, close, volume");
  const out = rows.filter(Boolean).map((r) => {
    const x = r.split(",");
    const raw = x[it].trim();
    const t = /^\d+$/.test(raw) ? (raw.length <= 10 ? Number(raw) * 1000 : Number(raw)) : new Date(raw).getTime();
    return { t, o: Number(x[io]), h: Number(x[ih]), l: Number(x[il]), c: Number(x[ic]), v: iv >= 0 ? Number(x[iv]) || 0 : 0 };
  });
  return out.sort((a, b) => a.t - b.t);
}

const BASE = "https://api.upstox.com/v3/historical-candle";
const DAY = 86_400_000;

async function getCandles(path: string): Promise<Candle[]> {
  const token = process.env.UPSTOX_ACCESS_TOKEN;
  if (!token) throw new Error("UPSTOX_ACCESS_TOKEN is not set.");
  const res = await fetch(`${BASE}/${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store" });
  if (!res.ok) throw new Error(`Upstox ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const rows: any[] = (await res.json()).data?.candles ?? [];
  return rows.map((r) => ({ t: new Date(r[0]).getTime(), o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] }));
}

// Upstox v3 allows one month per request up to 15-minute candles, one quarter above that, one decade for days.
const SERIES = {
  day: { path: "days/1", maxDays: 3600 },
  "30minute": { path: "minutes/30", maxDays: 85 },
  "1minute": { path: "minutes/1", maxDays: 27 },
};

/** Candles from `from` until now, oldest first, including today's session for intraday intervals. */
export async function fetchUpstoxCandles(instrumentKey: string, interval: keyof typeof SERIES, from: number, now = Date.now()): Promise<Candle[]> {
  const { path, maxDays } = SERIES[interval], key = encodeURIComponent(instrumentKey);
  const byTime = new Map<number, Candle>();
  const put = (cs: Candle[]) => cs.forEach((c) => byTime.set(c.t, c));
  for (let a = from; istDay(a) <= istDay(now); a += (maxDays + 1) * DAY) {
    const b = Math.min(a + maxDays * DAY, now);
    put(await getCandles(`${key}/${path}/${istDay(b)}/${istDay(a)}`));
  }
  if (interval !== "day") put(await getCandles(`intraday/${key}/${path}`));
  return [...byTime.values()].sort((x, y) => x.t - y.t);
}

/** Daily + 30-minute candles for the rule engine, finished candles only. */
export async function fetchEngineCandles(instrumentKey: string, ltfDays: number, now = Date.now()) {
  // 620 extra calendar days cover the 400 daily candles the engine reads.
  const [daily, half] = await Promise.all([
    fetchUpstoxCandles(instrumentKey, "day", now - (ltfDays + 620) * DAY, now),
    fetchUpstoxCandles(instrumentKey, "30minute", now - ltfDays * DAY, now),
  ]);
  return {
    htf: daily.filter((c) => istDay(c.t) < istDay(now)),
    ltf: half.filter((c) => c.t + 1_800_000 <= now || nseClose(c.t) <= now),
  };
}

/** SYNTHETIC demo data, clearly not real market data. Seeded so results repeat. */
export function demoCandles(scenario: "uptrend" | "ranging" | "downtrend"): { htf: Candle[]; ltf: Candle[] } {
  let s = scenario === "uptrend" ? 11 : scenario === "ranging" ? 5 : 23;
  const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const gauss = () => (rand() + rand() + rand() - 1.5) * 2;
  const drift = scenario === "uptrend" ? 0.0035 : scenario === "downtrend" ? -0.0035 : 0;
  const build = (n: number, start: number, step: number, d: number, vol: number, t0: number): Candle[] => {
    const out: Candle[] = []; let p = start;
    for (let i = 0; i < n; i++) {
      const o = p; const ret = scenario === "ranging" ? -0.04 * Math.log(p / start) + vol * gauss() : d + vol * gauss();
      const c = o * (1 + ret);
      const h = Math.max(o, c) * (1 + Math.abs(gauss()) * vol * 0.4), l = Math.min(o, c) * (1 - Math.abs(gauss()) * vol * 0.4);
      out.push({ t: t0 + i * step, o, h, l, c, v: Math.round(100000 * (0.8 + rand() * 0.4)) }); p = c;
    }
    return out;
  };
  const day = 86_400_000, half = 1_800_000, now = Date.now();
  const htf = build(320, 100, day, drift, 0.008, now - 320 * day);
  const ltf = build(150, htf[htf.length - 1].c, half, drift / 8, 0.0025, now - 150 * half);
  if (scenario !== "ranging") {
    // pullback toward the EMA zone, then a reaction candle on higher volume
    const s2 = scenario === "uptrend" ? 1 : -1;
    for (let i = 0; i < 9; i++) {
      const p = ltf[ltf.length - 1]; const o = p.c, c = o * (1 - s2 * 0.0016);
      ltf.push({ t: p.t + half, o, h: Math.max(o, c) * 1.0007, l: Math.min(o, c) * 0.9993, c, v: 90000 });
    }
    const p = ltf[ltf.length - 1];
    const o1 = p.c, c1 = o1 * (1 - s2 * 0.0008);
    ltf.push({ t: p.t + half, o: o1, h: Math.max(o1, c1) * 1.0004, l: Math.min(o1, c1) * 0.9996, c: c1, v: 95000 });
    const o2 = c1 * (1 - s2 * 0.0004), c2 = o1 * (1 + s2 * 0.0022);
    ltf.push({ t: p.t + 2 * half, o: o2, h: Math.max(o2, c2) * 1.0005, l: Math.min(o2, c2) * 0.9995, c: c2, v: 190000 });
  }
  return { htf, ltf };
}

/** SYNTHETIC random-walk history for trying the backtest page: 30-minute NSE-hours candles plus matching daily candles. */
export function demoHistory(days = 900, seed = 7, now = Date.now()): { htf: Candle[]; ltf: Candle[] } {
  let s = seed;
  const rand = () => { s = (Math.imul(s, 1664525) + 1013904223) | 0; return (s >>> 0) / 4294967296; };
  const gauss = () => (rand() + rand() + rand() + rand() - 2) * 1.7;
  const htf: Candle[] = [], ltf: Candle[] = [];
  let p = 1000, drift = 0, n = 0;
  for (let d = days; d > 0; d--) {
    const day = istDay(now - d * DAY), midnight = new Date(`${day}T00:00:00+05:30`).getTime();
    if ([0, 6].includes(new Date(day).getUTCDay())) continue;
    if (n++ % 60 === 0) drift = (rand() - 0.45) * 0.0006; // a new trend about every 60 sessions
    const bars: Candle[] = [];
    for (let k = 0; k < 13; k++) {
      const o = p, c = o * (1 + drift + 0.0028 * gauss());
      bars.push({
        t: midnight + 9.25 * 3_600_000 + k * 1_800_000, o, c,
        h: Math.max(o, c) * (1 + rand() * 0.0012), l: Math.min(o, c) * (1 - rand() * 0.0012), v: Math.round(60000 + rand() * 90000),
      });
      p = c;
    }
    ltf.push(...bars);
    htf.push({ t: midnight, o: bars[0].o, c: p, h: Math.max(...bars.map((x) => x.h)), l: Math.min(...bars.map((x) => x.l)), v: bars.reduce((x, y) => x + y.v, 0) });
  }
  return { htf, ltf };
}
