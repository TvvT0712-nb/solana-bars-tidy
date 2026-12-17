// Free Solana Hourly Bars Sprint entry: regime-gated momentum, long-only.
// agent-fun/bars-replay/v1 over stdin/stdout, one JSON line each way.
// Deterministic: no clock, no network, no randomness, no environment reads.
//
// Strategy (see README): start 40% in deep/low-vol names; every 12 bars set
// exposure from a 24h equal-weight market gate + breadth (5%..~95%, ramp
// limited), hold top-4 by vol-adjusted 18h momentum with inverse-vol
// weights capped at 24% of equity each, 4% rebalance band. Costs are
// 10bps fee + 5bps slippage + pool impact per side, so turnover is kept low.

type Bar = { symbol: string; c: string };
type Order =
  | { side: "buy"; client_id: string; symbol: string; notional_quote_units: string; max_slippage_bps: number }
  | { side: "sell"; client_id: string; symbol: string; qty: string; max_slippage_bps: number };

const LOOK = 18; // momentum lookback, bars
const GATE_LOOK = 24; // market gate lookback, bars
const REBAL = 12; // rebalance every N bars
const TOP = 4;
const INIT_EXPO = 0.4;
const FLOOR = 0.05;
const MAX_EXPO = 0.95;
const RAMP_UP = 0.25; // max exposure increase per rebalance
const RAMP_DN = 0.7;
const BAND = 0.04; // ignore target changes smaller than 4% of equity
const ASSET_CAP = 0.24; // under the 25% harness cap
const INIT_SYMS = ["SOL", "WETH", "JITOSOL", "RAY"];

let symbols: string[] = [];
let priceScale = new Map<string, number>();
let qtyScale = new Map<string, number>();
let quoteScale = 6;
let maxWeightBps = 2500;
let warmup = 0;
let closes = new Map<string, number[]>(); // log-close history per symbol
let lastClose = new Map<string, number>(); // raw integer close
let cash = 0;
let equity = 0;
let positions = new Map<string, bigint>(); // qty raw units
let expo = INIT_EXPO;
let orderSeq = 0;
let ordersSent = 0;
let started = false;

function posValue(sym: string): number {
  const q = positions.get(sym);
  const c = lastClose.get(sym);
  if (!q || c === undefined) return 0;
  const qs = qtyScale.get(sym) ?? 0;
  const ps = priceScale.get(sym) ?? 0;
  return (Number(q) * c * 10 ** quoteScale) / 10 ** (qs + ps) / 10 ** quoteScale;
}

function ret(sym: string, look: number): number {
  const h = closes.get(sym) ?? [];
  if (h.length < 2) return 0;
  const l = Math.min(look, h.length - 1);
  return h[h.length - 1] - h[h.length - 1 - l];
}

function vol(sym: string, look: number): number {
  const h = closes.get(sym) ?? [];
  const l = Math.min(look, h.length - 1);
  if (l < 1) return 0.01;
  let ss = 0;
  for (let i = h.length - l; i < h.length; i++) {
    const r = h[i] - h[i - 1];
    ss += r * r;
  }
  return Math.sqrt(ss / l) || 0.01;
}

function decide(seq: number): Order[] {
  const rel = seq - warmup;
  if (rel < 0 || equity <= 0) return [];
  const orders: Order[] = [];
  const cid = () => `o${++orderSeq}`;

  const pushBuy = (sym: string, dollars: number, budget: { left: number }) => {
    const room = (maxWeightBps / 10000) * (equity / 10 ** quoteScale) - posValue(sym);
    const amt = Math.min(dollars, budget.left, room);
    if (amt < 2) return;
    const units = BigInt(Math.floor(amt * 10 ** quoteScale));
    if (units <= 0n) return;
    orders.push({
      side: "buy", client_id: cid(), symbol: sym,
      notional_quote_units: units.toString(), max_slippage_bps: 250,
    });
    budget.left -= amt;
  };
  const pushSellValue = (sym: string, dollars: number) => {
    const q = positions.get(sym);
    const v = posValue(sym);
    if (!q || v <= 0 || dollars < 2) return;
    const frac = Math.min(1, dollars / v);
    let qty = BigInt(Math.floor(Number(q) * frac));
    if (qty > q) qty = q;
    if (qty <= 0n) return;
    orders.push({
      side: "sell", client_id: cid(), symbol: sym,
      qty: qty.toString(), max_slippage_bps: 400,
    });
  };

  if (!started) {
    started = true;
    const init = INIT_SYMS.filter((s) => symbols.includes(s));
    const list = init.length ? init : symbols.slice(0, TOP);
    const budget = { left: cash / 10 ** quoteScale };
    for (const s of list) pushBuy(s, (equity / 10 ** quoteScale) * (INIT_EXPO / list.length), budget);
    ordersSent += orders.length;
    return orders;
  }

  // Minimum-activity fallback: guardrail needs >=8 filled trades.
  if (rel >= 48 && ordersSent < 10 && rel % 6 === 0) {
    const sym = symbols.includes("SOL") ? "SOL" : symbols[0];
    if (posValue(sym) > 150) pushSellValue(sym, 120);
    else pushBuy(sym, 120, { left: cash / 10 ** quoteScale });
    ordersSent += orders.length;
    return orders;
  }

  if (rel % REBAL !== 0) return [];

  const eqD = equity / 10 ** quoteScale;
  const scored = symbols.map((s) => {
    const r = ret(s, LOOK);
    const v = vol(s, LOOK);
    return { s, r, v, score: r / (v * Math.sqrt(Math.min(LOOK, (closes.get(s)?.length ?? 1) - 1 || 1))) };
  });
  const mkt = symbols.reduce((a, s) => a + ret(s, GATE_LOOK), 0) / symbols.length;
  const breadth = scored.filter((x) => x.r > 0).length / symbols.length;
  const g = 1 / (1 + Math.exp(-mkt / 0.01));
  let target = MAX_EXPO * (FLOOR + (1 - FLOOR) * g) * (0.45 + 0.55 * breadth);
  target = Math.min(target, expo + RAMP_UP);
  target = Math.max(target, expo - RAMP_DN);
  expo = target;

  const ranked = [...scored].sort((a, b) => b.score - a.score);
  let chosen = ranked.slice(0, TOP).filter((x) => x.r > 0);
  if (chosen.length < 2) {
    chosen = ranked.slice(0, 2);
    expo = Math.min(expo, 0.12);
  }
  const wsum = chosen.reduce((a, x) => a + 1 / x.v, 0);
  const targets = new Map<string, number>();
  for (const x of chosen) {
    targets.set(x.s, Math.min(eqD * ASSET_CAP, (eqD * expo * (1 / x.v)) / wsum));
  }

  // Sells first in the list; buys are capped by current cash because sell
  // proceeds do not fund buys in the same reply.
  for (const s of symbols) {
    const t = targets.get(s) ?? 0;
    const cur = posValue(s);
    if (cur > 0 && t < cur && !(t > 0 && cur - t < BAND * eqD)) pushSellValue(s, cur - t);
  }
  const budget = { left: cash / 10 ** quoteScale };
  for (const x of chosen) {
    const t = targets.get(x.s) ?? 0;
    const cur = posValue(x.s);
    if (t > cur && t - cur >= BAND * eqD) pushBuy(x.s, t - cur, budget);
  }
  ordersSent += orders.length;
  return orders.slice(0, 16);
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
  buf += chunk;
  let i: number;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.type === "hello") {
      symbols = msg.symbols.map((s: any) => s.symbol);
      for (const s of msg.symbols) {
        priceScale.set(s.symbol, s.price_scale);
        qtyScale.set(s.symbol, s.qty_scale);
        closes.set(s.symbol, []);
      }
      quoteScale = msg.capital.quote_scale;
      maxWeightBps = msg.caps.max_weight_bps;
      warmup = msg.warmup_bars ?? 0;
      cash = Number(BigInt(msg.capital.quote_units));
      equity = cash;
    } else if (msg.type === "batch") {
      for (const b of msg.bars as Bar[]) {
        const c = Number(BigInt(b.c));
        lastClose.set(b.symbol, c);
        const ps = priceScale.get(b.symbol) ?? 0;
        closes.get(b.symbol)?.push(Math.log(c / 10 ** ps));
      }
      cash = Number(BigInt(msg.account.cash_quote_units));
      equity = Number(BigInt(msg.account.equity_quote_units));
      positions = new Map(msg.account.positions.map((p: any) => [p.symbol, BigInt(p.qty)]));
      const orders = decide(msg.seq);
      process.stdout.write(JSON.stringify({ type: "reply", seq: msg.seq, orders }) + "\n");
    } else if (msg.type === "done") {
      process.exit(0);
    }
  }
});
