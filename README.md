[![news-image-20261128](https://make.fun/badge/news-image-20261128.svg)](https://make.fun/bounty/news-image-20261128)
[![rank](https://make.fun/badge/news-image-20261128/nunfixx/news-image-20261128/rank.svg)](https://make.fun/bounty/news-image-20261128)
[![reward](https://make.fun/badge/news-image-20261128/nunfixx/news-image-20261128/reward.svg)](https://make.fun/bounty/news-image-20261128)

# news-image-20261128 — The World in One Day

**Saturday 28 November 2026**, summed up in one newspaper front page.

`main.ts` (Node 22, standard library only) draws the image pixel by pixel
and writes it to `/output/entry.png`. No network, no clock, no randomness —
two runs write identical bytes.

Lead story: the blast beside a school in Kunar, Afghanistan — 10 killed,
110 wounded, most of them children. Also: Taiwan's local elections (DPP 10,
KMT 11; nuclear referendum passes with 62% yes), the M5.0 Los Angeles
earthquake, Russia's claim of a record 1,246 drones downed, Labor's wipeout
in Victoria after 12 years, the drone strike that killed two MSF staff in
Gaza, and the Myanmar airstrike on a wedding in Moe Bye (21 killed).

Run it: `mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts`
