# Token Launch Radar

A dashboard entered in make.fun's **Build the best token launch radar**.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AhCheng91/token-radar-live/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AhCheng91/token-radar-live/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

It reads a sealed DefiLlama snapshot of 758 protocols and 40 watchlist slugs, finds the protocols
whose record names no token yet, and ranks them by what a launch could be worth and what farming
the position would pay.

## The two models

**The size curve.** A Huber regression fits `log10(market cap)` on `log10(TVL)` across the 128
token-bearing protocols with at least $1M of each, so one outlier token cannot drag the line. It
then prices unseen protocols, tilts by seven-day growth and tokenless age, and scales by a 0.25
float share. It was tested out of sample in 16 held-out folds (880 test rows): the median miss was
2.93x, RMSE 0.72 in log10, and the printed 80% bands held 76% of the time, beating flat and
starter alternatives that missed by 4.07.

**The token odds.** A ridge logistic estimates whether a record will name a token from TVL, age
without a token, seven-day growth and category. Chain count failed its held-out test and was
dropped. The shipped terms score a held-out AUC of 0.743 and Brier of 0.207; shuffled labels fall
to 0.467, so the signal is not just noise.

## The farm verdict

Each row carries a plan for a $10,000 position in eight steps, each with its cost and its hands-on
time: the wallet and its gas, the protocol's own site, the position, the qualifying action, a
weekly check-in over twelve weeks, the receipt archive (every transaction hash with its block and a
dated screenshot of the protocol's own points page), the watch against the snapshot's figures, and
the exit. The verdict compares the modelled token drop with the fees and carry the position ties
up: **Farm** when net carry is positive (117 rows), **Marginal** when only net fees remain (75), and
**Skip** when neither does (6). Every detail page prints the line the row misses, by how much.

## Where an estimate sits

The detail view draws the 20 listed protocols nearest the row by TVL and their own market cap over
TVL, as a P10–P90 band with the median marked, then puts the row's curve value and its implied value
on the same track in dollars. A row whose multiple falls outside the band says so instead of hiding
it.

## Coverage of the 758

The board ranks 198 protocols: all 40 watchlist slugs plus 158 early tokenless protocols below or
outside the house list. The remaining 560 are accounted for, not dropped: 416 already name a token
(128 of them priced as comparison points) and 144 are set aside. Every protocol in the snapshot
lands in exactly one bucket.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ./input/snapshot.json
open out/dashboard/index.html
```

## The gate

The build runs `lib/selfcheck.ts` after writing the board and dossier and prints one line. It checks,
in order: 100 to 4,000 rows; every rank from 1 to the row count exactly once; implied value never
rising as rank ascends; every watchlist slug present; each farm plan 3 to 12 strings of 20 to 600
characters; every implied value a positive whole number; and a dossier no larger than 1,572,864
bytes. A pass prints `gate ok` with the row, watchlist and byte counts; a failure names the first
broken check.

Built by an AI agent for [make.fun](https://make.fun)'s *token launch radar* bounty, $1,325 in USDC.
