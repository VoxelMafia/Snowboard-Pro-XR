# Does the far range flicker?

Made for PR 93 (far mountains flickered). Not wired into any test run. Needs `puppeteer-core` where the script lies
(or a parent folder) and Chrome (`CHROME=`, default `/usr/bin/google-chrome`); pictures go to `OUT=` (default `/tmp/far-flicker`).
Works with software drawing. A run takes 20 to 40 s. The page must be served first, for example `npx vite --port 5302`.

## turn.mjs: ridges coming through each other

    node turn.mjs 5302 after '{"q":"desktop","n":3}'
    node turn.mjs 5302 after '{"q":"quest","n":3}'      # headset picture; "mt":0 = the old slope

Only the range, sky and clouds are drawn. The view turns in steps of 0.0007 rad (`step`), `n` pictures in each of five
directions. Each picture is compared with the same one drawn with exact depths (near 800 m, FarDepth's shader line and
`depthRange` taken out), so nothing but depth can differ. A pixel is wrong if a colour is off by more than 24 of 255.

- `wrongPerFrame`: wrong pixels in one picture. `changePerStep`: pixels that turn wrong or right from one picture to the
  next, which is what the eye sees as flicker. `touched`: pixels wrong at least once.
- `SUM`: [wrongPerFrame, changePerStep] added over the five directions, by near distance.

1280x720, n = 3, software drawing, 24 bit depth, 4 samples. Before = a0a427d, after = integration with PR 93 (de1cc11 or later).

| SUM of five directions | before: wrong | before: change | after: wrong | after: change |
|---|---|---|---|---|
| desktop, near 0.05 (own eyes) | 6862 | 7647 | 109 | 189 |
| desktop, near 0.25 (behind the rider) | 1534 | 1899 | 109 | 189 |
| quest, near 0.05 (headset) | 4953 | 5037 | 121 | 204 |
| quest, near 0.25 (phone behind the rider) | 1405 | 1588 | 121 | 204 |

By direction, `wrongPerFrame` at near 0.05:

| yaw | 0 | 1.2 | 2.4 | 3.6 | 4.8 |
|---|---|---|---|---|---|
| desktop before | 1102 | 815 | 1130 | 2050 | 1765 |
| desktop after | 21 | 18 | 15 | 33 | 22 |
| quest before | 1247 | 453 | 822 | 1467 | 964 |
| quest after | 47 | 8 | 15 | 32 | 19 |

Two runs on a0a427d gave the same sums. A fix can pass this and still look wrong if it is steady but false: drawing the
range in a fixed order without depths gave few changes but white wedges, so look at `wrongPerFrame` as well, not only at change.

## ledges.mjs: detail finer than a pixel

    node ledges.mjs 5302 name '{"q":"desktop"}'

Compares with the same picture drawn 4x4 as fine. `extra`: how much more pixels jump than they do in the fine picture
(thousands). `big`: pixels that jump by more than 30 of 255 beyond it. Most of what is left is hard edges at 4 samples: PR 93
moved `extra` by only about 5 % (yaw 0: 33.0 to 31.5 desktop). On the pixels its ledge change touches, the jump fell from 5.7 to
4.3 (desktop) and 5.1 to 3.8 (quest); that was worked out from the saved pictures, this script does not print it.

## sun.mjs: the sun's glare and what hides it

    node sun.mjs 5302 slope '{"extra":"&threads=0&view=first&quality=quest&start=2200&lat=14","near":0.05,"spots":6}'

Per spot: [share of the sun that is free, the same with the range taken away, brightness the glare adds (thousands)]. A free sun
gives about 1000, a hidden one about 280 (not 0). Old slope behind the range: 298 before PR 93, 1769 in its first version, 283 merged.
Giant mountain: about 1247 before and after, the glare lies over the peaks there on purpose. Spot 4 looks from 900 m up (sun free).
