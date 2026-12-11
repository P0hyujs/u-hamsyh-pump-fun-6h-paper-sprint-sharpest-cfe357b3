// Fresh-launch sniper for agent-fun/replay/v2 (pump.fun bonding curves).
//
// Thesis: on this replay almost every curve bleeds out, so the only edge is to be
// early, small, and gone fast. We watch each curve from its CreateEvent and buy only
// launches that look organic in their first few slots: a modest creator buy (skin in
// the game, not a whale), a handful of distinct early buyers (not a bundled cluster),
// no creator sale, no big early dump, and a price that has barely run yet. We take
// profit quickly (+12%), cut losers quickly (-9%), trail the rare runner, and never
// hold past a short slot budget. A pacing probe keeps the guardrail (fills / coins)
// on track when the filter is quiet.
//
// Pure function of the batches it is fed: no clock, no randomness, no I/O, so the
// two graded executions produce byte-identical action logs.

import { type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1_000_000_000;
const CURVE_FEE = 0.0125; // protocol 95 bps + creator 30 bps
const BPS = 10_000;

export interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Lamports to aim for per coin in total (each reply still capped at 1% of real SOL). */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: number;
  /** Buys after the first one, each on a later batch, while the coin keeps qualifying. */
  maxAdds: number;
  /** An add needs the price at least this far (bps) above the previous buy's decision price. */
  addStepBps: number;
  /** An add waits this many slots after the previous buy was decided. */
  addDelay: number;
  /** Lamports per add (each still capped at 1% of real SOL). */
  addLamports: number;
  /** An add needs the recent net flow at least this (lamports). */
  addMinFlowLamports: number;
  /** Real SOL reserve window at decision time (lamports). */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: lamports window. */
  minDevBuy: number;
  maxDevBuy: number;
  /** Trades seen and distinct (non-creator) buyers seen before entry. */
  minTrades: number;
  minBuyers: number;
  /** Distinct non-creator buyers before entry, at most: a launch bundled by many wallets is a dump in waiting. */
  maxBuyers: number;
  /** Lamports sold by others / lamports bought, as bps, at most. */
  maxSellRatioBps: number;
  /** Largest single non-creator sell seen, as bps of the real SOL reserve before it, at most. */
  maxBigSellBps: number;
  /** Price now over the create price, as bps: window. */
  minRunupBps: number;
  maxRunupBps: number;
  /** The recent-flow window (slots) and what it must show. */
  flowWindow: number;
  minFlowLamports: number;
  minRecentBuyers: number;
  /** Creator sold before entry: skip the coin. */
  skipDevSold: boolean;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** Exit when the position is worth this much over its cost (bps). */
  tpBps: number;
  /** Exit when it is worth this much under its cost (bps). */
  slBps: number;
  /** Trailing stop arms once value is this far over cost (bps); then exits this far under peak (bps). */
  trailArmBps: number;
  trailBps: number;
  /** Exit after holding this many slots regardless. */
  maxHold: number;
  /** Exit at once when the creator sells. */
  exitOnDevSell: boolean;
  /** Exit when no trade has been seen for this many slots. */
  staleSlots: number;
  /** Exit when recent net flow falls below this (lamports). */
  exitFlowLamports: number;
  /** Guardrail pacing: target fills over this many seconds of block time. */
  fillTarget: number;
  /** Guardrail pacing: target distinct coins (0 = probes off). */
  targetCoins: number;
  windowSeconds: number;
  /** Probe size (lamports) for guardrail pacing round trips. */
  probeLamports: number;
  /** Most probe positions open at once. */
  maxProbes: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 2,
  stakeLamports: 150_000_000,
  minBuyLamports: 10_000_000,
  maxAdds: 1,
  addStepBps: 500,
  addDelay: 2,
  addLamports: 100_000_000,
  addMinFlowLamports: 0,
  minRealSol: 1_000_000_000,
  maxRealSol: 30_000_000_000,
  minDevBuy: 200_000_000,
  maxDevBuy: 2_500_000_000,
  minTrades: 2,
  minBuyers: 2,
  maxBuyers: 2,
  maxSellRatioBps: 3_000,
  maxBigSellBps: 5_000,
  minRunupBps: 0,
  maxRunupBps: 3_000,
  flowWindow: 10,
  minFlowLamports: 0,
  minRecentBuyers: 1,
  skipDevSold: true,
  buySlippageBps: 2_000,
  tpBps: 1_200,
  slBps: 900,
  trailArmBps: 800,
  trailBps: 600,
  maxHold: 12,
  exitOnDevSell: true,
  staleSlots: 1_000_000,
  exitFlowLamports: -1_000_000_000_000,
  fillTarget: 0,
  targetCoins: 0,
  windowSeconds: 21_600,
  probeLamports: 10_000_000,
  maxProbes: 1,
};

interface Tick {
  slot: number;
  isBuy: boolean;
  sol: bigint;
  user: Pubkey;
}

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  /** Create-time reserves: the price run-up is measured against them. */
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldByOthers: bigint;
  bigSellBps: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  /** Trades of the last flowWindow slots (older ones dropped as new ones come). */
  recent: Tick[];
  buysSent: number;
  spentSent: bigint;
  /** Decision price (vq/vt as a pair) of the last buy sent. */
  lastBuyVq: bigint;
  lastBuyVt: bigint;
  lastBuySlot: number;
  /** Never buy it again (exited, filtered out for good, or completed). */
  done: boolean;
  complete: boolean;
}

interface Held {
  openedSlot: number;
  peakBps: number; // peak value over cost, in bps (10000 = cost)
  /** True once a sell of this position is in flight. */
  exiting: boolean;
  /** True once the trailing stop has armed. */
  trailed: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): { onBatch(state: BotState, batch: Batch): OrderInput[] } {
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const probes = new Set<Pubkey>();
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;

  const coinOf = (mint: Pubkey, slot: number): Coin => {
    let c = coins.get(mint);
    if (c === undefined) {
      c = {
        mint, createSlot: slot, creator: '', vq0: 0n, vt0: 0n, devBuy: 0n, trades: 0,
        buyers: new Set(), bought: 0n, soldByOthers: 0n, bigSellBps: 0n, devSold: false,
        lastTradeSlot: slot, recent: [], buysSent: 0, spentSent: 0n, lastBuyVq: 0n,
        lastBuyVt: 0n, lastBuySlot: -1e9, done: false, complete: false,
      };
      coins.set(mint, c);
    }
    return c;
  };

  /** Net flow (buys minus sells, lamports) over the recent window. */
  const recentFlow = (c: Coin, now: number): bigint => {
    let net = 0n;
    let buyers = 0;
    const seen = new Set<Pubkey>();
    for (const t of c.recent) {
      if (t.slot <= now - p.flowWindow) continue;
      net += t.isBuy ? t.sol : -t.sol;
      if (t.isBuy && !seen.has(t.user)) { seen.add(t.user); buyers++; }
    }
    return net;
  };
  const recentBuyers = (c: Coin, now: number): number => {
    const seen = new Set<Pubkey>();
    for (const t of c.recent) if (t.slot > now - p.flowWindow && t.isBuy) seen.add(t.user);
    return seen.size;
  };

  /** Price now as a ratio over the create price, in bps (10000 = flat). */
  const runupBps = (c: Coin, vq: bigint, vt: bigint): number => {
    if (c.vq0 === 0n || c.vt0 === 0n || vt === 0n) return 0;
    const now = Number(vq) / Number(vt);
    const at0 = Number(c.vq0) / Number(c.vt0);
    if (at0 <= 0) return 0;
    return Math.round((now / at0) * BPS);
  };

  const entryOk = (c: Coin, now: number, rq: bigint, vq: bigint, vt: bigint): boolean => {
    const age = now - c.createSlot;
    if (age < p.minAge || age > p.maxAge) return false;
    if (rq < BigInt(p.minRealSol) || rq > BigInt(p.maxRealSol)) return false;
    if (c.devBuy < BigInt(p.minDevBuy) || c.devBuy > BigInt(p.maxDevBuy)) return false;
    if (c.trades < p.minTrades) return false;
    if (c.buyers.size < p.minBuyers || c.buyers.size > p.maxBuyers) return false;
    if (p.skipDevSold && c.devSold) return false;
    if (c.bought > 0n && (c.soldByOthers * BigInt(BPS)) / c.bought > BigInt(p.maxSellRatioBps)) return false;
    if (c.bigSellBps > BigInt(p.maxBigSellBps)) return false;
    const run = runupBps(c, vq, vt);
    if (run < BPS + p.minRunupBps || run > BPS + p.maxRunupBps) return false;
    if (recentFlow(c, now) < BigInt(p.minFlowLamports)) return false;
    if (recentBuyers(c, now) < p.minRecentBuyers) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const touched = new Set<Pubkey>();

      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
        }
        // A sell that was rejected or failed leaves the position held: allow a fresh exit.
        if (f.side === 'sell' && f.status !== 'filled') {
          const h = held.get(f.mint);
          if (h !== undefined) h.exiting = false;
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const c = coinOf(e.mint, e.slot);
          c.creator = e.user;
          c.vq0 = BigInt(e.virtual_quote_reserves);
          c.vt0 = BigInt(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const c = coinOf(e.mint, e.slot);
          const sol = BigInt(e.sol_amount);
          c.trades++;
          c.lastTradeSlot = e.slot;
          if (e.is_buy) {
            c.bought += sol;
            if (e.user !== c.creator) c.buyers.add(e.user);
            else if (e.slot === c.createSlot) c.devBuy += sol;
          } else {
            if (e.user === c.creator) c.devSold = true;
            else {
              c.soldByOthers += sol;
              const rqBefore = BigInt(e.real_quote_reserves) + sol;
              if (rqBefore > 0n) {
                const bps = Number((sol * BigInt(BPS)) / rqBefore);
                if (bps > Number(c.bigSellBps)) c.bigSellBps = BigInt(bps);
              }
            }
          }
          c.recent.push({ slot: e.slot, isBuy: e.is_buy, sol, user: e.user });
          while (c.recent.length > 0 && c.recent[0]!.slot <= now - p.flowWindow) c.recent.shift();
          touched.add(e.mint);
        } else if (e.event === 'CompleteEvent') {
          coinOf(e.mint, e.slot).complete = true;
        }
      }

      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      // --- exits first: take profit, stop loss, trailing stop, dev sell, stale, max hold.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const c = coins.get(mint);
            if (c !== undefined) c.done = true;
          }
          continue;
        }
        if (curve === undefined || curve.complete || h.exiting) continue;
        const tokens = Number(pos.token_amount);
        const vq = Number(curve.virtual_quote_reserves);
        const vt = Number(curve.virtual_token_reserves);
        const value = ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost <= 0) continue;
        const valueBps = Math.round((value / cost) * BPS);
        if (valueBps > h.peakBps) h.peakBps = valueBps;
        if (valueBps >= BPS + p.trailArmBps) h.trailed = true;
        const c = coins.get(mint);
        const devSoldExit = p.exitOnDevSell && c !== undefined && c.devSold;
        const stale = now - (c?.lastTradeSlot ?? now) > p.staleSlots;
        const flowExit = c !== undefined && recentFlow(c, now) < BigInt(p.exitFlowLamports);
        const exit =
          valueBps >= BPS + p.tpBps ||
          valueBps <= BPS - p.slBps ||
          (h.trailed && valueBps <= h.peakBps - p.trailBps) ||
          devSoldExit || stale || flowExit ||
          now - h.openedSlot > p.maxHold;
        if (!exit) continue;
        if (pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        h.exiting = true;
      }

      // --- probe exits: sell the probe as soon as its buy has landed.
      for (const mint of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // --- entries and adds, only on curves that traded this batch.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      for (const mint of touched) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const c = coins.get(mint)!;
        if (c.done) continue;
        const h = held.get(mint);
        const vq = curve.virtual_quote_reserves;
        const vt = curve.virtual_token_reserves;
        const rq = curve.real_quote_reserves;
        let wantLamports: number;
        if (h === undefined) {
          if (slotsLeft <= 0) continue;
          if (!entryOk(c, now, rq, vq, vt)) continue;
          wantLamports = p.stakeLamports;
        } else {
          // Add into strength only: price stepped up from the last buy, flow still positive.
          if (h.exiting || c.buysSent > p.maxAdds || now - c.lastBuySlot < p.addDelay) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          const lastPrice = Number(c.lastBuyVq) / Number(c.lastBuyVt);
          const nowPrice = Number(vq) / Number(vt);
          if (lastPrice <= 0 || nowPrice < lastPrice * (1 + p.addStepBps / BPS)) continue;
          if (recentFlow(c, now) < BigInt(p.addMinFlowLamports)) continue;
          wantLamports = p.addLamports;
        }
        const capLamports = Number(state.maxBuyLamports(mint));
        let amount = Math.min(capLamports, wantLamports);
        if (amount > (free - tx) * LAMPORTS) amount = Math.floor((free - tx) * LAMPORTS);
        if (amount < p.minBuyLamports) continue;
        orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(amount)), max_slippage_bps: p.buySlippageBps });
        free -= amount / LAMPORTS + tx;
        c.buysSent++;
        c.spentSent += BigInt(Math.floor(amount));
        c.lastBuyVq = vq;
        c.lastBuyVt = vt;
        c.lastBuySlot = now;
        if (h === undefined) {
          held.set(mint, { openedSlot: now, peakBps: BPS, exiting: false, trailed: false });
          slotsLeft--;
        }
      }

      // --- guardrail pacing: tiny probe round trips when fills/coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.windowSeconds);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.fillTarget * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeLamports * BPS) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of touched) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) < minRq * 1.5) continue;
            if (free < p.probeLamports / LAMPORTS + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(p.probeLamports), max_slippage_bps: p.buySlippageBps });
            probes.add(mint);
            free -= p.probeLamports / LAMPORTS + tx;
          }
        }
      }
      return orders;
    },
  };
}
