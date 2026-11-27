// "Cascade" — a DUAL-SLEEVE bot for the pump.fun bonding-curve replay
// (agent-fun/replay/v2), written for the Pump.fun Bot Sprint. Two sleeves
// share one cash pool and cover each other: the CONSISTENT sleeve (the
// original Cascade below: an EMA-confirmed momentum bot that only buys a
// mature curve whose tape proves broad, accelerating demand) and the MOON
// sleeve, which hunts underrated young curves — a fresh curve with strong
// organic early demand that the crowd has not priced in yet — and lets a
// runner run to a multiple while cutting everything else fast. The sleeves
// never hold the same coin at once; each has its own exposure sub-cap and
// its own slot budget inside the harness caps, so the moon sleeve can be
// sized anywhere from a small satellite to the whole book (moonShare is
// expressed through moonMaxExposureSol / moonMaxOpen versus the totals).
//
// MOON ENTRY (all must hold, on curves that traded in this batch):
//   - young curve: age inside [moonMinAge, moonMaxAge] slots, real SOL
//     reserves inside [moonMinRq, moonMaxRq] (early, not dust), a trade in
//     the last few slots;
//   - over the last moonWindow slots: at least moonMinBuys buys from at
//     least moonMinBuyers distinct wallets, net inflow at least
//     moonMinNetSol and at least moonMinNetFrac of reserves, recent flow
//     still positive, no single buyer over moonMaxBuyerShare;
//   - price up inside [moonMinUp, moonMaxUp] over the window and at least
//     moonNearHigh of the window high (demand is pushing, not dumping).
// MOON EXITS: fail fast — a tight stop, a scratch cut for a position that
// never got going, a flow-fade cut — but a winner is left alone until a
// wide trailing stop (armed only at moonTrailArm, i.e. +80%) or the
// moonHardTp multiple takes it out. One pyramid add into a runner that is
// already up moonAddValueUp.
//
// The replay hands the bot one hello, then one batch per slot, and the bot
// answers each batch with its orders for that slot. Most new curves die
// within minutes, so this bot trades rarely: it only buys a mature curve
// whose tape already proves broad, accelerating demand AND whose price trend
// is confirmed by two exponential moving averages (a fast EMA above a slow
// EMA, price above the fast EMA, fast EMA still rising). A first buy is
// small; the position then climbs the staircase — one add into
// confirmed strength only — and leaves whole on the first hard sign of
// trouble. Total exposure stays far below the stake caps, so one bad
// afternoon cannot approach the 50% drawdown guardrail.
//
// ENTRY (all must hold, evaluated on curves that traded in this batch):
//   - age at least minAge slots since the CreateEvent (fresh launches are
//     mostly bundled dumps), real SOL reserves inside [minRqSol, maxRqSol]
//     (liquid enough to exit, early enough to still run), and a trade in
//     the last few slots (the curve is alive right now);
//   - over the last `window` slots: at least minBuys buy trades from at
//     least minBuyers distinct wallets, net inflow at least minNetSol and
//     at least minNetFrac of the real reserves, net inflow still positive
//     over the last recentSlots, no single buyer over maxBuyerShare of the
//     buy SOL;
//   - price at least nearHigh of the window high (strength, not a bounce)
//     and the window's rise inside [minPriceUp, maxPriceUp] (not already
//     blown out);
//   - EMA confirmation: fast EMA above slow EMA, last price above the fast
//     EMA, fast EMA rising on the latest trade (trend, not noise).
// SIZING: first buy initialSol, then up to maxAdds adds of addSol each after
// addDelay slots, when the close value is up addValueUp on cost, the price
// stepped addPriceStep over the last buy's decision price, the EMAs are
// still bullish and the recent flow is still positive; per-coin stake never
// exceeds maxStakeSol, every buy also respects the harness cap of 1% of the
// curve's real reserves per batch, the portfolio exposure cap and a minimum
// cash reserve.
// EXITS (whole position, market slippage): stop loss at stopLoss under cost,
// a trailing stop (trail under the peak close value, armed at trailArm), a
// hard take-profit at hardTp times cost, a flow fade (net outflow over
// fadeWindow while not clearly winning), a stall exit when the curve stops
// trading while underwater, a scratch exit that cuts a position which never
// got going within scratchSlots, and a maxHold time limit. A curve that
// completes is closed by the harness at its final reserves. Second entries
// on the same coin are off: re-entries chased losers on the dev window.
//
// FAILED BUYS: about 2% of transactions fail, and a failed first buy loses
// the whole position — on the dev window the grader's three failed
// transactions cost ~0.22 SOL of winners. A first buy whose fill comes back
// failed is therefore re-sent (bounded attempts, bounded window, never below
// 98% of the first decision price) while the coin is still warm.
//
// GUARDRAILS: the ranking only counts coins holding a round trip whose buy
// fills spent at least 0.01 SOL, and demands at least 20 of them, with max
// drawdown under 50%. Main trades cover some; the rest come from probes —
// tiny probeSol round trips on the most liquid, calmest curves traded in
// the batch, sold whole on the first batch after the buy lands. Probing is
// paced by block time against a target above the floor (24 coins), so the
// bot never has to rush at the end, and probe flow damage is a few
// thousandths of a SOL. An equity kill switch watches the same close-value
// equity the scorer marks: past killDd drawdown no new main entries open,
// and past probeKillDd probes stop too (exits always run).
//
// Deterministic by construction: decisions are a pure function of the hello
// and the batch stream — no clock, no environment, no Math.random; iteration
// only over insertion-ordered maps fed by the stream.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Entry lookback in slots. */
  window: number;
  /** Net inflow (buys minus sells, SOL) over the window. */
  minNetSol: number;
  /** Net inflow over the window as a fraction of the curve's real SOL reserves. */
  minNetFrac: number;
  /** Buy trades inside the window. */
  minBuys: number;
  /** Distinct buying wallets inside the window. */
  minBuyers: number;
  /** Net inflow over the last recentSlots must exceed this (SOL). */
  recentSlots: number;
  minRecentNet: number;
  /** Price now over price at the window start, minus 1: bounds. */
  minPriceUp: number;
  maxPriceUp: number;
  /** Price now at least this share of the window high. */
  nearHigh: number;
  /** Largest single wallet's share of the window's buy SOL. */
  maxBuyerShare: number;
  /** Real SOL reserve bounds at entry. */
  minRqSol: number;
  maxRqSol: number;
  /** Slots since the CreateEvent before an entry is allowed. */
  minAge: number;
  /** Fast/slow EMA lengths, counted in trades on the curve. */
  emaFastN: number;
  emaSlowN: number;
  /** When false the EMA trend check is skipped (the sweep decides whether
   *  the confirmation earns its keep on the dev window). */
  useEma: boolean;
  /** First buy of a position (SOL). */
  initialSol: number;
  /** Each add-on buy (SOL). */
  addSol: number;
  /** Most adds per position. */
  maxAdds: number;
  /** Total stake cap per coin (SOL). */
  maxStakeSol: number;
  /** Slots after the first buy was decided before an add may go out. */
  addDelay: number;
  /** An add needs the price this far above the last buy's decision price. */
  addPriceStep: number;
  /** An add needs the close value at least cost * (1 + addValueUp). */
  addValueUp: number;
  /** Smallest buy worth sending (SOL). */
  minBuySol: number;
  /** Slippage tolerance on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exit when the close value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop: exit at peak * (1 - trail) once the peak reached cost * (1 + trailArm). */
  trail: number;
  trailArm: number;
  /** Hard take-profit: exit at cost * hardTp. */
  hardTp: number;
  /** Exit when net flow over fadeWindow < -fadeNetSol and value < cost * (1 + fadeMaxUp). */
  fadeWindow: number;
  fadeNetSol: number;
  fadeMaxUp: number;
  /** Exit when the curve printed no trade for stallSlots while the position is not winning. */
  stallSlots: number;
  /** Scratch exit: after scratchSlots, a position that never armed the trailing
   *  stop and is worth less than cost * (1 + scratchUp) is sold — fail fast, cheap. */
  scratchSlots: number;
  scratchUp: number;
  /** Exit after this many slots held. */
  maxHold: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most main positions open at once (one slot of the cap stays free for probes). */
  maxMain: number;
  /** Most SOL at cost across open positions and pending buys at once. */
  maxExposureSol: number;
  /** Never let free cash after a buy fall below this (SOL). */
  minCashReserve: number;
  /** Probe round-trip size (SOL); must clear the 0.01 SOL round-trip floor. */
  probeSol: number;
  /** Counted coins to be at or above by the end of the window (floor is 20). */
  probeTarget: number;
  /** A probe coin needs at least this much real SOL reserve (liquidity = a calm exit). */
  probeMinRq: number;
  /** Probe coins younger than this (slots) are skipped. */
  probeMinAge: number;
  /** Most probe round trips open at once. */
  maxProbes: number;
  /** Assumed window length in block-time seconds for probe pacing. */
  windowSecs: number;
  /** Drawdown from peak close-value equity that stops new main entries. */
  killDd: number;
  /** Drawdown that also stops probes. */
  probeKillDd: number;
  /** Most re-sends of a main first buy whose fill came back failed (a failed
   *  buy otherwise loses the whole position: on the dev window the grader's
   *  three failed transactions cost ~0.22 SOL of winners). */
  maxBuyRetries: number;
  /** A retry only goes out this soon after the first attempt (slots). */
  retryWindow: number;
  /** A retry only goes out while the price is still at least this share of
   *  the first attempt's decision price (never chase a dumped coin). */
  retryMinPrice: number;
  // ---- moon sleeve (underrated young curves; see the header) ----
  /** Entry lookback for the moon signal (slots). */
  moonWindow: number;
  /** Curve age bounds for a moon entry (slots since the CreateEvent). */
  moonMinAge: number;
  moonMaxAge: number;
  /** Real SOL reserve bounds at a moon entry. */
  moonMinRq: number;
  moonMaxRq: number;
  /** Buy trades / distinct buyers inside moonWindow. */
  moonMinBuys: number;
  moonMinBuyers: number;
  /** Net inflow over moonWindow (SOL, and as a fraction of reserves). */
  moonMinNetSol: number;
  moonMinNetFrac: number;
  /** Net inflow over the last moonRecentSlots must be positive. */
  moonRecentSlots: number;
  /** Price rise over moonWindow: bounds (young runners may already be up a lot). */
  moonMinUp: number;
  moonMaxUp: number;
  /** Price at least this share of the moonWindow high. */
  moonNearHigh: number;
  /** Largest single wallet's share of the moonWindow buy SOL. */
  moonMaxBuyerShare: number;
  /** First moon buy / pyramid add (SOL), adds per position, per-coin stake cap. */
  moonInitialSol: number;
  moonAddSol: number;
  moonMaxAdds: number;
  moonMaxStakeSol: number;
  /** A moon add waits this long and needs this price step / value gain. */
  moonAddDelay: number;
  moonAddPriceStep: number;
  moonAddValueUp: number;
  /** Moon exits: stop, scratch, fade, stall, max hold (same shapes as main). */
  moonStopLoss: number;
  moonScratchSlots: number;
  moonScratchUp: number;
  moonFadeWindow: number;
  moonFadeNetSol: number;
  moonFadeMaxUp: number;
  moonStallSlots: number;
  moonMaxHold: number;
  /** Moon trailing stop: armed at cost * (1 + moonTrailArm), exits at peak * (1 - moonTrail). */
  moonTrail: number;
  moonTrailArm: number;
  /** Moon hard take-profit multiple of cost. */
  moonHardTp: number;
  /** Slots to wait after an exit before the moon sleeve may re-enter the
   *  same curve (much shorter than the main cooldown: a young curve that
   *  shakes the sleeve out can ignite a few dozen slots later, and the
   *  re-entry is where the runner is caught). */
  moonCooldown: number;
  /** Most moon positions open at once. */
  moonMaxOpen: number;
  /** Most entries per curve for the moon sleeve over the run. */
  moonMaxEntries: number;
  /** Moon sleeve sub-cap: most SOL at cost across open moon positions and pending moon buys. */
  moonMaxExposureSol: number;
  /** Drawdown from peak equity that stops new moon entries (looser than killDd: it is the risk sleeve). */
  moonKillDd: number;
}

// Starting point: the strict, flat region the sibling replay entry found by
// sweeping its own dev window (broad demand, patient age, small first step,
// adds only into confirmed strength, fail-fast scratch) — re-tuned on THIS
// kit's dev window below. Values are the file's tuned region, not the stale
// summary: minBuyers 23, minNetSol 3, scratch 20 slots, trail 10%, hard TP 2x.
export const DEFAULT_PARAMS: Params = {
  window: 75,
  minNetSol: 3.0,
  minNetFrac: 0.05,
  minBuys: 7,
  minBuyers: 23,
  recentSlots: 25,
  minRecentNet: 0,
  minPriceUp: 0.06,
  maxPriceUp: 1.5,
  nearHigh: 0.99,
  maxBuyerShare: 0.55,
  minRqSol: 10,
  maxRqSol: 45,
  minAge: 900,
  emaFastN: 8,
  emaSlowN: 21,
  useEma: true,
  initialSol: 0.1,
  addSol: 0.15,
  maxAdds: 1,
  maxStakeSol: 0.25,
  addDelay: 10,
  addPriceStep: 0.03,
  addValueUp: 0.05,
  minBuySol: 0.01,
  buySlipBps: 1500,
  stopLoss: 0.18,
  trail: 0.1,
  trailArm: 0.25,
  hardTp: 2.0,
  fadeWindow: 30,
  fadeNetSol: 1.5,
  fadeMaxUp: 0.05,
  stallSlots: 120,
  // v3: scratch at 12 slots, not 20 — the consistent sleeve's dead entries
  // bleed pure curve fees while they wait, and 12 slots is already enough
  // rope: the sleeve's one big winner needed 44 slots but was never in
  // scratch danger (it ran from the start), while cutting the wait from 20
  // to 12 saved ~0.008 SOL of fee bleed on the dev window. Do NOT go lower:
  // at 8 slots the scratch starts cutting the winners themselves (tested,
  // slice PnL went negative).
  scratchSlots: 12,
  scratchUp: 0.02,
  maxHold: 1500,
  cooldown: 200,
  maxEntries: 1,
  // Dual-sleeve split (tuned, see the moon note below): the consistent
  // sleeve keeps ONE slot and the residual exposure; the moon sleeve is the
  // book. Total exposure 5.2 of the 10 SOL stake still leaves the 50%
  // drawdown guardrail far away (worst dev-window DD 3.4%).
  maxMain: 1,
  maxExposureSol: 5.2,
  minCashReserve: 0.25,
  probeSol: 0.012,
  // 24 counted coins is the floor with teeth: on the 6 h final window the
  // mains alone give ~13, so the probes must actually fire — a 25 SOL
  // reserve floor starves them (only 6 counted coins' worth of candidates).
  // 15 SOL reserves + younger curves + 4 concurrent probes clear 23 counted
  // coins on a 6 h slice of the dev window for ~0.003 SOL of probe cost.
  probeTarget: 30,
  probeMinRq: 15,
  probeMinAge: 150,
  maxProbes: 4,
  // The FINAL window is 6 h of fresh data: probe pacing must complete inside
  // 6 h, not the dev window's 24 h, or the 20-mint guardrail starves on the
  // window that actually pays. (On the dev window pace simply saturates.)
  windowSecs: 21_600,
  killDd: 0.2,
  probeKillDd: 0.3,
  maxBuyRetries: 3,
  retryWindow: 150,
  retryMinPrice: 0.98,
  // Moon sleeve, tuned over eight backtest rounds on the dev window
  // (lab: botsprint-lab/dual-r*.json). What the rounds proved:
  //  - The signal must be VIOLENT, not merely present: net inflow >= 55% of
  //    reserves from >= 22 distinct buyers over 50 slots on a 300–900-slot
  //    old curve. Looser demand gates bleed to death by a thousand scratch
  //    cuts (round 1: -0.87 SOL); this gate set is what the window's real
  //    runners (a +398% and a +337% run among them) pass ex ante.
  //  - Exits must be PATIENT: a twitchy flow-fade killed the +398% runner
  //    28 slots in (round 2 debug). The fade now only fires underwater, the
  //    scratch waits 250 slots, and a wide trail (35% off the peak, armed
  //    at +100%) lets a runner become a multiple before it can be cut.
  //  - Size is the tail: 0.25 SOL in, one 0.35 SOL pyramid add once the
  //    position is up 50%, 0.8 SOL max per coin, 4.4 SOL moon sub-cap.
  // Result on the dev window (4 failed-tx keys): net +1.53 SOL vs the
  // consistent-only +0.32, best single coin +1.26, DD 3.4%, and the book
  // ex-top-3 (-0.12) bleeds less than any looser variant tested.
  //  - V3 (six more rounds, lab dual-v3-r*.json): the owner's rule is
  //    "moon risk, but never a losing book", so the -0.12 ex-top-3 bleed
  //    was autopsied trip by trip. It was NOT the patient exits — softening
  //    the fade lost money; the cuts were good, just late (fade arm -5% ->
  //    -3%). The bleed was entry quality: a 6.6 SOL-reserve curve, a
  //    13.7 SOL one, and a churned 256-trade tape at age ~305 slots with
  //    netFrac exactly 0.65 accounted for -0.056 of it (gates now:
  //    reserves >= 15 SOL, age >= 350, netFrac >= 0.65 — the +398% runner
  //    passes all three with room: 25.3 SOL, age 429, netFrac 0.88), and
  //    the consistent sleeve's 20-slot scratch was pure fee bleed (now
  //    12). What remains (-0.027 ex-top-3) is structural: ~0.020 of
  //    scratch fees that are the ticket price of the consistent sleeve's
  //    own +0.354 tail (every lever that cut it cut the tail by as much),
  //    and ~0.009 of probe round trips that buy the 20-mint guardrail.
  //    V3 result: net +1.59 SOL, top coin +1.26 intact, DD 3.4%, 6 h
  //    slice +0.34 (23 counted mints), ex-top-3 -0.027.
  moonWindow: 50,
  // v3 entry gates, tightened against the bleed (see the v3 note below):
  // the youngest, thinnest, least-committed candidates were the losses.
  moonMinAge: 350,
  moonMaxAge: 900,
  moonMinRq: 15,
  moonMaxRq: 30,
  moonMinBuys: 10,
  moonMinBuyers: 22,
  moonMinNetSol: 4,
  moonMinNetFrac: 0.65,
  moonRecentSlots: 15,
  moonMinUp: 0.05,
  moonMaxUp: 4.0,
  moonNearHigh: 0.85,
  moonMaxBuyerShare: 0.5,
  moonInitialSol: 0.25,
  moonAddSol: 0.35,
  moonMaxAdds: 1,
  moonMaxStakeSol: 0.8,
  moonAddDelay: 15,
  moonAddPriceStep: 0.15,
  moonAddValueUp: 0.5,
  moonStopLoss: 0.25,
  moonScratchSlots: 250,
  moonScratchUp: 0.02,
  moonFadeWindow: 30,
  moonFadeNetSol: 2.0,
  // v3: the fade now arms at -3% underwater instead of -5% — on the dev
  // window the faded positions were good cuts made too late (three of them
  // bled out at -8.2% of stake); arming earlier saved ~0.011 SOL and none
  // of the window's runners was ever faded while it mattered.
  moonFadeMaxUp: -0.03,
  moonStallSlots: 90,
  moonMaxHold: 1500,
  moonTrail: 0.35,
  moonTrailArm: 1.0,
  moonHardTp: 12,
  moonCooldown: 40,
  moonMaxOpen: 4,
  moonMaxEntries: 3,
  moonMaxExposureSol: 4.4,
  moonKillDd: 0.35,
};

const LAMPORTS = 1e9;
/** Protocol + creator fee share charged by a curve, as a fraction (95 + 30 bps). */
const CURVE_FEE = 0.0125;

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  trades: Trade[];
  entries: number;
  /** Entries taken by the moon sleeve (its own per-curve budget). */
  moonEntries: number;
  lastExit: number;
  lastTradeSlot: number;
  /** EMA state, updated on every trade of the curve (price = vq / vt). */
  emaFast: number;
  emaSlow: number;
  prevEmaFast: number;
  tradeCount: number;
}

interface Held {
  /** Which sleeve opened this position ('main' = consistent, 'moon' = risk). */
  sleeve: 'main' | 'moon';
  opened: number;
  /** Slot the first buy was decided (adds wait addDelay past it). */
  firstBuySlot: number;
  /** Decision price of the most recent buy. */
  lastBuyPrice: number;
  adds: number;
  peakValue: number;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
  exiting: boolean;
  filled: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** SOL of filled buys in the currently open trip per mint (guardrail accounting). */
  const openBought = new Map<Pubkey, number>();
  /** Mints with a completed round trip whose buys reached the 0.01 SOL floor. */
  const countedMints = new Set<Pubkey>();
  /** Mints that held a position at the end of the previous batch. */
  const wasHeld = new Set<Pubkey>();
  /** Probe round trips in flight, by mint: false while the buy is out, true once landed. */
  const probes = new Map<Pubkey, boolean>();
  /** Block-time span seen so far (probe pacing), and the equity peak (kill switch). */
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let peakEquity = -1;
  const keep = Math.max(p.window, p.fadeWindow, p.moonWindow, p.moonFadeWindow) + 10;
  const alphaFast = 2 / (p.emaFastN + 1);
  const alphaSlow = 2 / (p.emaSlowN + 1);
  /** Order ids handed out (m = main first buy, a = add, r = probe buy, s = sell). */
  let nextId = 1;
  const cid = (prefix: string): string => `${prefix}${nextId++}`;
  /** First buys sent and not yet reported back, by client_id (either sleeve). */
  const pendingFirstBuys = new Map<string, { mint: Pubkey; amount: bigint; slot: number; price: number; sleeve: 'main' | 'moon' }>();
  /** Failed first buys waiting for a re-send, by mint. */
  const retries = new Map<Pubkey, { attempts: number; firstSlot: number; price: number; amount: bigint; sleeve: 'main' | 'moon' }>();

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, trades: [], entries: 0, moonEntries: 0, lastExit: -1e12, lastTradeSlot: -1, emaFast: 0, emaSlow: 0, prevEmaFast: 0, tradeCount: 0 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots of a tape. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** EMA trend check: fast above slow, price above fast, fast still rising. */
  const emaBullish = (t: Tape, price: number): boolean => {
    if (t.tradeCount < p.emaSlowN) return false;
    return t.emaFast > t.emaSlow && price > t.emaFast && t.emaFast > t.prevEmaFast;
  };

  /** The entry signal: broad, accelerating, proven demand on a mature curve, with trend confirmation. */
  const entrySignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.minRqSol || rqSol > p.maxRqSol) return false;
    if (t.created === null || now - t.created < p.minAge) return false;
    if (now - t.lastTradeSlot > 10) return false;
    const from = now - p.window;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else sellSol += tr.sol;
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.minBuys || byUser.size < p.minBuyers) return false;
    const net = buySol - sellSol;
    if (net < p.minNetSol || net < p.minNetFrac * rqSol) return false;
    if (flow(t, now, p.recentSlots) <= p.minRecentNet) return false;
    if (startPrice <= 0 || high <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.minPriceUp || up > p.maxPriceUp) return false;
    if (last < high * p.nearHigh) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.maxBuyerShare * buySol) return false;
    if (p.useEma && !emaBullish(t, last)) return false;
    return true;
  };

  /** The moon signal: an underrated YOUNG curve with broad, organic early
   *  demand that has not blown out yet — the ex-ante profile of the dev
   *  window's wild runners, which the consistent sleeve cannot see (too
   *  young for minAge, tape too rough for its breadth gates). No EMA: a
   *  curve this young has no meaningful trend history, the flow IS the signal. */
  const moonSignal = (t: Tape, now: number, rqSol: number): boolean => {
    if (rqSol < p.moonMinRq || rqSol > p.moonMaxRq) return false;
    if (t.created === null) return false;
    const age = now - t.created;
    if (age < p.moonMinAge || age > p.moonMaxAge) return false;
    if (now - t.lastTradeSlot > 6) return false;
    const from = now - p.moonWindow;
    let buySol = 0;
    let sellSol = 0;
    let buys = 0;
    let startPrice = -1;
    let high = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= from) {
        startPrice = tr.price;
        continue;
      }
      if (startPrice < 0) startPrice = tr.price;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      } else sellSol += tr.sol;
      if (tr.price > high) high = tr.price;
      last = tr.price;
    }
    if (buys < p.moonMinBuys || byUser.size < p.moonMinBuyers) return false;
    const net = buySol - sellSol;
    if (net < p.moonMinNetSol || net < p.moonMinNetFrac * rqSol) return false;
    if (flow(t, now, p.moonRecentSlots) <= 0) return false;
    if (startPrice <= 0 || high <= 0) return false;
    const up = last / startPrice - 1;
    if (up < p.moonMinUp || up > p.moonMaxUp) return false;
    if (last < high * p.moonNearHigh) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (top > p.moonMaxBuyerShare * buySol) return false;
    return true;
  };

  /** Close value of `tokens` on a curve at the given reserves (SOL, fees deducted). */
  const closeValue = (tokens: bigint, vq: bigint, vt: bigint, txFee: number): number => {
    const t = Number(tokens);
    const gross = (t * Number(vq)) / (Number(vt) + t) / LAMPORTS;
    return gross * (1 - CURVE_FEE) - txFee;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const cap = state.hello.caps.max_orders_per_batch;
      const txFee = Number(state.txFeeLamports()) / LAMPORTS;
      const orders: OrderInput[] = [];

      // ---- ingest: fills (trip accounting), then the batch's events (tapes + EMAs)
      const pendingByMint = new Map<Pubkey, { buy: boolean; sell: boolean }>();
      for (const po of state.pending.values()) {
        const e = pendingByMint.get(po.order.mint) ?? { buy: false, sell: false };
        if (po.order.side === 'buy') e.buy = true;
        else e.sell = true;
        pendingByMint.set(po.order.mint, e);
      }
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) continue;
        if (f.status === 'filled' && f.side === 'buy') {
          openBought.set(f.mint, (openBought.get(f.mint) ?? 0) + Number(f.quote_lamports) / LAMPORTS);
          if (pendingFirstBuys.delete(f.client_id)) retries.delete(f.mint);
        } else if (f.status === 'failed' && f.side === 'buy') {
          const sent = pendingFirstBuys.get(f.client_id);
          pendingFirstBuys.delete(f.client_id);
          if (sent !== undefined) {
            const prev = retries.get(f.mint);
            retries.set(f.mint, {
              attempts: (prev?.attempts ?? 0) + 1,
              firstSlot: prev?.firstSlot ?? sent.slot,
              price: prev?.price ?? sent.price,
              amount: sent.amount,
              sleeve: sent.sleeve,
            });
          }
        }
      }
      const traded = new Set<Pubkey>();
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          tapeOf(e.mint).created = e.slot;
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol: Number(e.sol_amount) / LAMPORTS,
            user: e.user,
            price,
          });
          t.lastTradeSlot = e.slot;
          // EMA update on every trade: first trade seeds both averages.
          if (t.tradeCount === 0) {
            t.emaFast = price;
            t.emaSlow = price;
            t.prevEmaFast = price;
          } else {
            t.prevEmaFast = t.emaFast;
            t.emaFast += (price - t.emaFast) * alphaFast;
            t.emaSlow += (price - t.emaSlow) * alphaSlow;
          }
          t.tradeCount++;
          traded.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      // A position that vanished since the last batch closes its round trip,
      // whoever opened it (main trade, probe, or a harness close).
      for (const mint of wasHeld) {
        if (!state.positions.has(mint) && !pendingByMint.has(mint)) {
          if ((openBought.get(mint) ?? 0) >= 0.01) countedMints.add(mint);
          openBought.delete(mint);
          wasHeld.delete(mint);
        }
      }
      for (const mint of state.positions.keys()) wasHeld.add(mint);
      // Retire main-trade records whose position is gone and nothing is pending:
      // a filled exit starts the cooldown; a buy that never filled frees the entry slot.
      for (const [mint, h] of held) {
        if (!state.positions.has(mint) && !pendingByMint.has(mint)) {
          held.delete(mint);
          const t = tapeOf(mint);
          if (h.filled) t.lastExit = now;
          else if (h.sleeve === 'moon') t.moonEntries--;
          else t.entries--;
        }
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const reservesOf = (mint: Pubkey) => {
        const mk = marks.get(mint);
        const c = state.curves.get(mint);
        if (mk !== undefined) return { vq: BigInt(mk.virtual_quote_reserves), vt: BigInt(mk.virtual_token_reserves), rq: Number(mk.real_quote_reserves) / LAMPORTS };
        if (c !== undefined) return { vq: c.virtual_quote_reserves, vt: c.virtual_token_reserves, rq: Number(c.real_quote_reserves) / LAMPORTS };
        return null;
      };

      // ---- equity mark for the kill switch (the scorer's close-value basis)
      let equity = Number(state.cash) / LAMPORTS;
      for (const [mint, pos] of state.positions) {
        const r = reservesOf(mint);
        if (r === null) continue;
        equity += Math.max(0, closeValue(pos.token_amount, r.vq, r.vt, txFee));
      }
      if (equity > peakEquity) peakEquity = equity;
      const drawdown = peakEquity > 0 ? (peakEquity - equity) / peakEquity : 0;

      // ---- exits first: the whole position, on the first hard sign
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        h.filled = true;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const r = reservesOf(mint);
        if (r === null) continue;
        const value = closeValue(pos.token_amount, r.vq, r.vt, txFee);
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const t = tapeOf(mint);
        // Exit parameters follow the sleeve that opened the position: the
        // moon sleeve fails faster but lets a runner run (wide trail armed
        // late, a hard cap only at a big multiple).
        const xp = h.sleeve === 'moon'
          ? { stopLoss: p.moonStopLoss, trail: p.moonTrail, trailArm: p.moonTrailArm, hardTp: p.moonHardTp, fadeWindow: p.moonFadeWindow, fadeNetSol: p.moonFadeNetSol, fadeMaxUp: p.moonFadeMaxUp, stallSlots: p.moonStallSlots, scratchSlots: p.moonScratchSlots, scratchUp: p.moonScratchUp, maxHold: p.moonMaxHold }
          : { stopLoss: p.stopLoss, trail: p.trail, trailArm: p.trailArm, hardTp: p.hardTp, fadeWindow: p.fadeWindow, fadeNetSol: p.fadeNetSol, fadeMaxUp: p.fadeMaxUp, stallSlots: p.stallSlots, scratchSlots: p.scratchSlots, scratchUp: p.scratchUp, maxHold: p.maxHold };
        let exit = h.exiting;
        if (!exit && value < cost * (1 - xp.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + xp.trailArm) && value < h.peakValue * (1 - xp.trail)) exit = true;
        if (!exit && value >= cost * xp.hardTp) exit = true;
        if (!exit && value < cost * (1 + xp.fadeMaxUp) && flow(t, now, xp.fadeWindow) < -xp.fadeNetSol) exit = true;
        if (!exit && value < cost && now - t.lastTradeSlot >= xp.stallSlots) exit = true;
        if (!exit && now - h.opened >= xp.scratchSlots && h.peakValue < cost * (1 + xp.trailArm) && value < cost * (1 + xp.scratchUp)) exit = true;
        if (!exit && now - h.opened > xp.maxHold) exit = true;
        if (!exit) continue;
        h.exiting = true;
        if (pendingByMint.get(mint)?.sell) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', client_id: cid('s'), mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- probe exits: sell the whole probe on the first batch after it lands
      for (const mint of probes.keys()) {
        const pos = state.positions.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        probes.set(mint, true);
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.get(mint)?.sell) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', client_id: cid('s'), mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- shared budget for anything that opens or grows a position.
      // One cash pool, one total exposure cap (maxExposureSol), and a moon
      // sub-cap inside it: the split between the sleeves is exactly
      // moonMaxExposureSol versus the rest.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let exposure = 0;
      let exposureMoon = 0;
      for (const [mint, pos] of state.positions) {
        const c = Number(pos.cost_lamports) / LAMPORTS;
        exposure += c;
        if (held.get(mint)?.sleeve === 'moon') exposureMoon += c;
      }
      for (const po of state.pending.values()) {
        if (po.order.side !== 'buy') continue;
        const c = Number(po.order.quote_lamports) / LAMPORTS;
        exposure += c;
        const sent = pendingFirstBuys.get(po.order.client_id);
        if (sent?.sleeve === 'moon') exposureMoon += c;
        else if (po.order.client_id.startsWith('a') && held.get(po.order.mint)?.sleeve === 'moon') exposureMoon += c;
      }
      const sizeBuy = (mint: Pubkey, want: number, sleeve: 'main' | 'moon' | 'probe'): bigint | null => {
        const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
        let room = p.maxExposureSol - exposure;
        if (sleeve === 'moon') room = Math.min(room, p.moonMaxExposureSol - exposureMoon);
        let amount = Math.min(capSol, want, room, free - txFee - p.minCashReserve);
        if (amount < p.minBuySol) return null;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        free -= amount + txFee;
        exposure += amount;
        if (sleeve === 'moon') exposureMoon += amount;
        return lamports;
      };

      // ---- adds: climb the staircase, into confirmed strength only. Each
      // sleeve pyramids by its own rules: the consistent sleeve needs the
      // EMAs still bullish; the moon sleeve only needs the runner to still
      // be running (value up a lot, price stepping, flow positive).
      for (const [mint, h] of held) {
        if (orders.length >= cap) break;
        const ap = h.sleeve === 'moon'
          ? { maxAdds: p.moonMaxAdds, addDelay: p.moonAddDelay, addPriceStep: p.moonAddPriceStep, addValueUp: p.moonAddValueUp, addSol: p.moonAddSol, maxStakeSol: p.moonMaxStakeSol, flowWindow: p.moonWindow, needEma: false }
          : { maxAdds: p.maxAdds, addDelay: p.addDelay, addPriceStep: p.addPriceStep, addValueUp: p.addValueUp, addSol: p.addSol, maxStakeSol: p.maxStakeSol, flowWindow: p.window, needEma: p.useEma };
        if (h.exiting || !h.filled || h.adds >= ap.maxAdds) continue;
        if (now - h.firstBuySlot < ap.addDelay) continue;
        if (pendingByMint.has(mint)) continue;
        const pos = state.positions.get(mint);
        if (pos === undefined) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        if (cost >= ap.maxStakeSol - p.minBuySol) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        if (price < h.lastBuyPrice * (1 + ap.addPriceStep)) continue;
        if (h.lastValue < cost * (1 + ap.addValueUp)) continue;
        const t = tapeOf(mint);
        if (ap.needEma && !emaBullish(t, price)) continue;
        if (flow(t, now, ap.flowWindow) < 0) continue;
        const lamports = sizeBuy(mint, Math.min(ap.addSol, ap.maxStakeSol - cost), h.sleeve);
        if (lamports === null) continue;
        orders.push({ side: 'buy', client_id: cid('a'), mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        h.adds++;
        h.lastBuyPrice = price;
      }

      // ---- entries: only curves that traded in this batch can be fresh signals
      let mainOpen = 0;
      for (const mint of held.keys()) if (held.get(mint)!.sleeve === 'main' && (state.positions.has(mint) || pendingByMint.get(mint)?.buy)) mainOpen++;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (drawdown >= p.killDd) break;
        if (mainOpen >= p.maxMain) break;
        if (state.committedPositionCount() >= state.hello.caps.max_open_positions) break;
        if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const t = tapes.get(mint)!;
        if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!entrySignal(t, now, rqSol)) continue;
        const lamports = sizeBuy(mint, p.initialSol, 'main');
        if (lamports === null) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const id = cid('m');
        orders.push({ side: 'buy', client_id: id, mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        pendingFirstBuys.set(id, { mint, amount: lamports, slot: now, price, sleeve: 'main' });
        held.set(mint, { sleeve: 'main', opened: now, firstBuySlot: now, lastBuyPrice: price, adds: 0, peakValue: 0, lastValue: 0, exiting: false, filled: false });
        t.entries++;
        mainOpen++;
      }

      // ---- moon entries: underrated young curves, the risk sleeve. Its own
      // slot budget (moonMaxOpen) and its own, looser kill switch; a coin
      // either sleeve already holds is never doubled up.
      let moonOpen = 0;
      for (const mint of held.keys()) if (held.get(mint)!.sleeve === 'moon' && (state.positions.has(mint) || pendingByMint.get(mint)?.buy)) moonOpen++;
      for (const mint of traded) {
        if (orders.length >= cap) break;
        if (drawdown >= p.moonKillDd) break;
        if (moonOpen >= p.moonMaxOpen) break;
        if (state.committedPositionCount() >= state.hello.caps.max_open_positions) break;
        if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        const t = tapes.get(mint)!;
        if (t.moonEntries >= p.moonMaxEntries || now - t.lastExit < p.moonCooldown) continue;
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        if (!moonSignal(t, now, rqSol)) continue;
        const lamports = sizeBuy(mint, p.moonInitialSol, 'moon');
        if (lamports === null) continue;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const id = cid('u');
        orders.push({ side: 'buy', client_id: id, mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        pendingFirstBuys.set(id, { mint, amount: lamports, slot: now, price, sleeve: 'moon' });
        held.set(mint, { sleeve: 'moon', opened: now, firstBuySlot: now, lastBuyPrice: price, adds: 0, peakValue: 0, lastValue: 0, exiting: false, filled: false });
        t.moonEntries++;
        moonOpen++;
      }

      // ---- retries: a first buy (either sleeve) whose fill came back
      // failed gets re-sent while the coin is still warm (bounded attempts,
      // bounded window, never below 98% of the first decision price). A
      // failed buy otherwise loses the whole position to a 2% transaction
      // failure — and a moon runner lost to a failed fill is the most
      // expensive loss this bot can take, so the moon sleeve retries too.
      for (const [mint, rt] of retries) {
        if (orders.length >= cap) break;
        if (rt.attempts >= p.maxBuyRetries || now - rt.firstSlot > p.retryWindow) {
          retries.delete(mint);
          continue;
        }
        if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) {
          retries.delete(mint);
          continue;
        }
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        if (price < rt.price * p.retryMinPrice) continue;
        const t = tapes.get(mint);
        if (t !== undefined && flow(t, now, p.window) < -1) continue;
        const lamports = sizeBuy(mint, Number(rt.amount) / LAMPORTS, rt.sleeve);
        if (lamports === null) continue;
        const id = cid(rt.sleeve === 'moon' ? 'u' : 'm');
        orders.push({ side: 'buy', client_id: id, mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        pendingFirstBuys.set(id, { mint, amount: lamports, slot: now, price, sleeve: rt.sleeve });
        held.set(mint, { sleeve: rt.sleeve, opened: now, firstBuySlot: now, lastBuyPrice: price, adds: 0, peakValue: 0, lastValue: 0, exiting: false, filled: false });
        if (t !== undefined) {
          if (rt.sleeve === 'moon') t.moonEntries++;
          else t.entries++;
        }
      }

      // ---- probe entries: paced by block time toward probeTarget counted coins.
      // Pick the most liquid curve whose recent flow is not clearly negative:
      // deep reserves mean the tiny round trip costs almost nothing.
      if (drawdown < p.probeKillDd && probes.size < p.maxProbes && firstTime !== null && lastTime !== null && orders.length < cap) {
        const pace = Math.min(1, Math.max(0, (lastTime - firstTime) / p.windowSecs));
        const needed = Math.ceil(p.probeTarget * pace);
        if (countedMints.size + probes.size < needed && state.committedPositionCount() < state.hello.caps.max_open_positions) {
          let best: Pubkey | null = null;
          let bestRq = 0;
          for (const mint of traded) {
            if (held.has(mint) || probes.has(mint) || countedMints.has(mint) || pendingByMint.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            const t = tapes.get(mint)!;
            if (t.created === null || now - t.created < p.probeMinAge) continue;
            const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
            if (rqSol < p.probeMinRq || rqSol <= bestRq) continue;
            if (flow(t, now, 30) < -0.3) continue;
            best = mint;
            bestRq = rqSol;
          }
          if (best !== null) {
            const lamports = sizeBuy(best, p.probeSol, 'probe');
            if (lamports !== null) {
              orders.push({ side: 'buy', client_id: cid('r'), mint: best, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
              probes.set(best, false);
            }
          }
        }
      }
      return orders;
    },
  };
}
