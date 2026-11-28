# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/jis987/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/jis987/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar over a sealed DefiLlama snapshot (758 protocols, as of 2026-11-14). It ranks every pre-token protocol — the 40-protocol watchlist above the $50M TVL floor plus 160 early finds below it — by implied launch value, and gives each one a concrete farm plan.

**Model radar-2 — peer-multiple valuation.** Instead of one flat multiple for every protocol, a row's base multiple is the median market-cap / TVL ratio of the *live-token protocols in the same category*, winsorised to [0.01, 10] and shrunk toward the global median by peer count, so a two-peer category cannot shout down a two-hundred-peer one. Implied value = TVL × peer multiple × growth factor (7d TVL change clamped to [-50, +100] at weight 0.35; a missing change scores -5 — silence is not momentum) × maturity factor (0.55–1.00 over four years listed with no token). Every factor of every row is printed on the board and in the dashboard, and the dashboard recomputes each row live and checks it against board.json.

**Farm plans** are derived per protocol from its category, chains, TVL and age: research and eligibility first, a fresh-wallet setup, a category-specific core action (young protocols under 90 days get a $10 test position first), a weekly qualifying rhythm, a hold that spans multiple snapshots, a safe claim step, and a written exit.

**Dashboard** (`dashboard/`, static, no network): the ranked board with search, category and chain filters, a per-protocol detail view with the full model breakdown and farm plan, a live-token view of protocols that already trade, and the peer-multiple table behind the model.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Reads the sealed snapshot, writes `board.json`, `data.js`, `dashboard/`, `screenshots/` and `dossier.json` to the output directory.

---

<sub>Entered on [make.fun](https://make.fun/?ref=zpha5r25&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
