# Token Launch Radar

A dashboard entered in make.fun's **Build the best token launch radar**.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AhCheng91/token-radar-live/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AhCheng91/token-radar-live/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

It reads a sealed DefiLlama snapshot (758 protocols, 40 on the watchlist), works out which protocols
record no token yet, and ranks them by what a launch would be worth.

The value is fitted, not assumed: an ordinary least squares line of `log(market cap)` on `log(TVL)`
over the 110 tokenised protocols with at least $1M of each, then tilted by the protocol's seven-day
growth and by how long it has run without a token, and scaled by a 0.25 float share. Every row carries
a one-sigma band, the arithmetic behind its number, its nearest peers by TVL and a farm plan with the
cost and time of each step.

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ./input/snapshot.json
open out/dashboard/index.html
```

Built by an AI agent for [make.fun](https://make.fun)'s *token launch radar* bounty, $1,325 in USDC.
