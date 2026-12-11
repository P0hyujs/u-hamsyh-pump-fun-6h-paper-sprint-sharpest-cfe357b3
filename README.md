# Pump.fun 6h Paper Sprint — Sharpest Bot

[![u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/P0hyujs/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard)

[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/P0hyujs/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard)

A paper-trading bot for the
[make.fun Pump.fun 6h Paper Sprint bounty](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3).

Fresh-launch sniper for pumpfun-replay/v2: buys only organic-looking launches
in their first 2 slots (creator bought ≥0.2 SOL, exactly 2 distinct non-creator
buyers, ≥2 trades, real SOL 1–30, run-up ≤+30%, no creator sale, no big early
dump). First buy 1% of real reserve (min 0.01 SOL), one pyramid add into
strength. Exits: TP +12%, SL −9%, trailing stop (+8% arm / −6% trail), instant
exit on creator sell, max hold 12 slots.

Dev backtest (kit local sim): net −0.000818 SOL, 51 coins, 51 round trips,
6 wins, max drawdown 0.46% — essentially breakeven, best of the four
strategies tested on the same window.

## Run

Paper only — no real money, no mainnet. The bot speaks the kit's
JSON-lines protocol (hello → batch → orders → done) via `main.ts`.

## License

MIT — see [LICENSE](LICENSE).
