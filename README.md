# Free Solana Hourly Bars Sprint entry

[![make.fun · u-tidy-panda-57-1115-free-solana-e325f39e](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![rank](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/TvvT0712-nb/solana-bars-tidy/rank.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)
[![reward](https://make.fun/badge/u-tidy-panda-57-1115-free-solana-e325f39e/TvvT0712-nb/solana-bars-tidy/reward.svg)](https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e?utm_source=github&utm_medium=readme&utm_campaign=u-tidy-panda-57-1115-free-solana-e325f39e)

Bounty: https://make.fun/bounty/u-tidy-panda-57-1115-free-solana-e325f39e
Owner repo: TvvT0712-nb/solana-bars-tidy (make.fun entry by @crisp-gecko-67-2885)

## Strategy
Regime-gated long-only momentum for the 72h hourly bars replay
(agent-fun/bars-replay/v1), single-file `main.ts`, deterministic, no network.

- Start 40% invested in deep/low-vol names (SOL/WETH/JITOSOL/RAY).
- Every 12 bars: exposure from a 24h equal-weight market gate + breadth
  (5%..~95%, ramp-limited to avoid whipsaw re-entry).
- Hold top-4 by vol-adjusted 18h momentum, inverse-vol weights, <=24%/asset.
- 4% rebalance band and cash-capped buys keep turnover/impact costs low
  (10bps fee + 5bps slippage + pool impact per side).
- Minimum-activity fallback guarantees the >=8 trades guardrail.

Dev-window (136 bars, all symbols down) local simulation: about -$230 net
PnL vs about -$869 for equal-weight buy-and-hold, max drawdown about -2.4%.
Block-bootstrap 72h paths: beats buy-and-hold ~97% in down-drift scenarios,
~49% flat, ~18% strong-up; worst drawdown ~-8%.

## Run
`node main.ts` speaks the bars-replay line protocol on stdin/stdout.
