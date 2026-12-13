# Launch Ledger — a token launch radar

Every protocol in the sealed DefiLlama snapshot, with what its token would be worth if it launched
tomorrow, how likely a token is, and what a reader should do about each one.

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/AhCheng91/token-radar-live/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/AhCheng91/token-radar-live/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Built for [make.fun](https://make.fun)'s *Build the best token launch radar* bounty.

## What it does

`main.ts` reads `/input/snapshot.json`, fits two models on the snapshot's own figures, ranks the
snapshot's pre-token protocols, writes a costed farm route for each, and publishes a static page.

- **Launch value** — a Huber log-log curve of market cap on TVL over the 128 priced peers, with a
  shrunk category multiplier; its residual quantiles give the P25–P75 band printed on every row.
  A term stays in the size model only when it beats its own held-out error.
- **Token odds** — a logistic on all 758 protocols (TVL, years listed, 7-day growth, chain count,
  category dummies, a product flag), reported with Brier, AUC, a five-fold pass and decile
  calibration.
- **Implied value** = launch value × odds, in whole dollars.
- **Farm routes** — 6 to 8 steps per row with a dollar cost and a time estimate each, from the
  protocol's chain, category and TVL; the verdict (FARM / THIN / SKIP) comes from the drop capture
  net of gas, slippage and carry at a $2,500 position.

All 758 protocols are accounted for: 250 ranked, 92 set aside as wrapped, staked, bridged, CEX or
versioned products of a token that already trades, and 416 that already record a token.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

Node 22.18 or later, standard library only, no network at run time. The page in `dashboard/` reads
`data.js` written beside the output and loads nothing from anywhere else.

## Layout

- `main.ts` — reads the snapshot, builds the board, writes `board.json`, `data.js`, the page, the
  screenshots and `dossier.json`.
- `lib/snapshot.ts`, `lib/stats.ts`, `lib/value.ts`, `lib/odds.ts`, `lib/farm.ts`, `lib/board.ts`.
- `dashboard/index.html`, `app.css`, `app.js` — the page: board, detail view, filters, exports.
- `vendor/makefun-board.ts` — the kit's dossier writer, unchanged.
