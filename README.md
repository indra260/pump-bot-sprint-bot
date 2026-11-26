# Cascade — an EMA-confirmed momentum bot for the pump.fun replay

[![Competition](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed.svg)](https://make.fun/c/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![Rank](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/indra260/pump-bot-sprint-bot/rank.svg)](https://make.fun/c/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)
[![Reward](https://make.fun/badge/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed/indra260/pump-bot-sprint-bot/reward.svg)](https://make.fun/c/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed)

An entry for [Pump.fun Bot Sprint: Make Bot And Win](https://make.fun/c/u-riidzhsn-pump-fun-bot-sprint-make-bot-and-win-cb203fed) on [make.fun](https://make.fun): a trading bot that plays 10 SOL of paper money over a recorded window of pump.fun bonding-curve activity (protocol `agent-fun/replay/v2`). Places go by net PnL; a prize needs a net PnL above holding cash and the guardrails met (round trips of at least 0.01 SOL on at least 20 coins, max drawdown at most 50%).

## How it trades

Most new curves die; a small minority run to completion. Cascade trades rarely and defensively:

- **Entries** only on mature curves (at least 900 slots old, 10–45 SOL of real reserves) whose last 75 slots prove broad, live demand: at least 7 buys from at least 23 distinct wallets, net inflow of at least 3 SOL and 5% of reserves, no wallet over 55% of the buy flow, price within 1% of the window high and up 6–150% over the window — plus EMA trend confirmation (the 8-trade fast average above the 21-trade slow average, price above the fast average, fast average still rising).
- **Sizing** is a staircase: a 0.10 SOL first step, then one 0.15 SOL add only into confirmed strength (price stepped up, position up at least 5% on cost, EMAs still bullish, flow still positive) — per-coin stake capped at 0.25 SOL, total exposure at 1.8 SOL, always inside the harness cap of 1% of a curve's real reserves per batch.
- **Exits** are fast and hard: an 18% stop loss, a scratch exit that cuts a position which never got going within 20 slots, a trailing stop of 10% armed at +25%, a 2x take-profit, flow-fade, stall and 1500-slot time exits. Second entries on the same coin are off: re-entries chased losers on the dev window.
- **Guardrails** are engineered, not hoped for: paced 0.012 SOL probe round trips on the most liquid curves keep the run above 20 counted coins (target 30), and the pacing is sized to the 6-hour final window — on a 6-hour slice of the dev window the bot still clears 23 counted coins. An equity kill switch stops new entries at 20% drawdown and probes at 30% — the dev-window max drawdown is about 0.3%.

On the kit's dev window the bot scores **+0.32 SOL net PnL** with **0.3% max drawdown**, 42 round trips over 39 counted coins (local sim, stable across failed-transaction keys) — where the kit's own pilot strategies land deep negative on the same engine.

## Layout

- `main.ts` — the entrypoint the grader runs (`node /bot/main.ts`); it hands the strategy to the SDK shim.
- `strategy.ts` — every trading decision, documented at the top of the file. A pure function of the hello and the batch stream: no clock, no environment, no randomness, so both graded executions produce byte-identical action logs.
- `vendor/makefun-bot.ts` — the kit's `agent-fun/replay/v2` SDK shim, vendored byte for byte (kept out of the authorship counts).

## Running it

The grader runs the bot in a sandbox with no network: it speaks JSON lines on stdin/stdout (a `hello`, one `batch` per slot carrying that slot's events, marks and fills, one reply of `orders` per batch, a final `done`). Locally, the kit's `grade-local` reproduces the dev grade, and its `--stress` mode replays rebuilt windows to show how much of the score leans on one day's coins.

## License

MIT — see `LICENSE`.
