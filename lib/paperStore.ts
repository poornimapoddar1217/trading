// Keeps the paper account in data/paper.json on this computer.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchUpstoxCandles } from "./candles";
import { advance, newPaperState } from "./paper";
import type { PaperSettings, PaperState } from "./paper";

const DIR = path.join(process.cwd(), "data"), FILE = path.join(DIR, "paper.json");

async function load(): Promise<PaperState> {
  let text: string;
  try { text = await readFile(FILE, "utf8"); } catch (e: any) {
    if (e.code === "ENOENT") return newPaperState();
    throw e;
  }
  try { return JSON.parse(text); } catch { throw new Error("data/paper.json is damaged. Fix or move the file, then try again."); }
}

async function save(s: PaperState) {
  await mkdir(DIR, { recursive: true });
  await writeFile(`${FILE}.tmp`, JSON.stringify(s, null, 1));
  await rename(`${FILE}.tmp`, FILE); // never leaves a half-written file
}

/** Fetch new prices for every tracked trade and apply them. */
async function refresh(s: PaperState): Promise<PaperState> {
  const since = new Map<string, number>();
  for (const x of [...s.pending, ...s.open])
    if (x.instrumentKey) since.set(x.instrumentKey, Math.min(x.lastT, since.get(x.instrumentKey) ?? Infinity));
  if (!since.size) return s;
  const feeds = Object.fromEntries(await Promise.all([...since].map(async ([k, t]) => [k, await fetchUpstoxCandles(k, "1minute", t)] as const)));
  return advance(s, feeds, Date.now());
}

// One change at a time, so two clicks cannot overwrite each other. Kept on globalThis because
// Next.js can load this module once per route.
const g = globalThis as { paperQueue?: Promise<unknown> };
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = (g.paperQueue ?? Promise.resolve()).then(fn);
  g.paperQueue = run.catch(() => {});
  return run;
}

export const readPaper = () => locked(load);

/** Brings prices up to date first, so the risk gates see today's real losses, then applies the change. */
export const updatePaper = (change: (s: PaperState) => PaperState = (s) => s) => locked(async () => {
  const before = await load(), s = await refresh(before);
  if (s !== before) await save(s);
  const next = change(s);
  if (next !== s) await save(next);
  return next;
});

/** Starts a new account. The old one is kept as data/paper-<time>.json. */
export const resetPaper = (settings: Partial<PaperSettings>) => locked(async () => {
  try { await rename(FILE, path.join(DIR, `paper-${Date.now()}.json`)); } catch (e: any) { if (e.code !== "ENOENT") throw e; }
  const s = newPaperState(settings);
  await save(s);
  return s;
});
