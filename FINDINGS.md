# What the loop found

Round 11, 645 places looked at so far. 13 open, 62 gone. Worst first.

### 1. The rider goes through railView/merged (riding into it)

Weight 1.4, seen 4 times at 4 places, first 2026-12-27 12:15, last 2026-12-28 15:32 UTC, **came back after it was gone**.

- Key: `solids/railView/merged/from-the-side`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?start=11333&lat=-150
- Again: `node tools/proof/loop.mjs --only=solids/ride-11-0`
- Numbers: `{"through":1,"throws":1,"deep":0.97,"spots":"feature:kind:rail","seen":"view=third&debug=1&start=9639&lat=-186"}`

![](pictures/solids-ride-11-0-railView-merged-from-the-side.jpg)

### 2. A hollow that holds the rider: 16 s without getting 8 m further

Weight 0.75, seen 2 times at 1 place, first 2026-12-28 12:44, last 2026-12-28 15:42 UTC.

- Key: `rides/stuck-face2-s2375-l800`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=2367&lat=80592
- Again: `node tools/proof/loop.mjs --only=rides/face2-km02-keys`
- Numbers: `{"s":2369,"lat":80593,"what":"16 s without getting 8 m further","replay":{"who":"keys","from":{"s":2114.7987981676124,"l":80693.67403731035,"v":6.231810092926025,"yaw":-0.09029141650535166},"to":3114.7987981676124,"seed":731470454},"path":["44.80s s2368.7 l80592.8 over snow -0.46 v1.5 snow","44.85s `

### 3. The far range flickers while riding (new-11c, looking to the right)

Weight 0.74, seen 3 times at 3 places, first 2026-12-27 21:45, last 2026-12-28 15:37 UTC, **came back after it was gone**.

- Key: `flicker/range-light`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=first&start=8580&lat=39822&autopilot=1&storm=0.8
- Again: `node tools/proof/loop.mjs --only=flicker/new-11c`
- Numbers: `{"look":"-90 degrees to the left of the game's camera","kind":"riding","share":0.5526,"worstSpot":0.56,"jump":43,"thing":"range","at":[32,168]}`

![](pictures/flicker-new-11c-riding.jpg)

### 4. The sea of clouds flickers while riding (new-11c, looking to the right)

Weight 0.69, seen 1 time at 1 place, first 2026-12-28 15:37, last 2026-12-28 15:37 UTC.

- Key: `flicker/clouds-light`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=first&start=8580&lat=39822&autopilot=1&storm=0.8
- Again: `node tools/proof/loop.mjs --only=flicker/new-11c`
- Numbers: `{"look":"-90 degrees to the left of the game's camera","kind":"riding","share":0.594,"worstSpot":0.88,"jump":55,"thing":"clouds","at":[128,296]}`

![](pictures/flicker-new-11c-riding.jpg)

### 5. The rider goes through iceView/order/near (falling onto it)

Weight 0.64, seen 4 times at 4 places, first 2026-12-27 20:37, last 2026-12-28 15:39 UTC.

- Key: `solids/iceView/order/near/from-above`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?start=15641&lat=79903
- Again: `node tools/proof/loop.mjs --only=solids/ride-2-2`
- Numbers: `{"through":12,"throws":28,"deep":2.51,"spots":"near:rock, near:wall","seen":"view=third&debug=1&start=15069&lat=79814","heights":"2 2.5 6.5 7 7.5"}`

![](pictures/solids-ride-2-2-iceView-order-near-from-above.jpg)

### 6. The rider goes through iceView/order/near (riding into it)

Weight 0.58, seen 3 times at 3 places, first 2026-12-27 20:37, last 2026-12-27 23:33 UTC.

- Key: `solids/iceView/order/near/from-the-side`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?start=2568&lat=39803
- Again: `node tools/proof/loop.mjs --only=solids/ride-5-1`
- Numbers: `{"through":3,"throws":14,"deep":1.51,"spots":"near:wall","seen":"view=third&debug=1&start=2405&lat=39814"}`

![](pictures/solids-ride-5-1-iceView-order-near-from-the-side.jpg)

### 7. A hollow that holds the rider: 19 s without getting 8 m further

Weight 0.57, seen 1 time at 1 place, first 2026-12-28 15:41, last 2026-12-28 15:41 UTC.

- Key: `rides/stuck-face2-s5900-l-1425`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=5904&lat=78364
- Again: `node tools/proof/loop.mjs --only=rides/face2-km05-keys`
- Numbers: `{"s":5904,"lat":78364,"what":"19 s without getting 8 m further","replay":{"who":"keys","from":{"s":5193.831957061775,"l":78530.61343421928,"v":9.281530577223748,"yaw":-0.20677711693570017},"to":6193.831957061775,"seed":754833979},"path":["77.20s s5904.3 l78363.5 over snow -0.58 v0.0 snow","77.25s s5`

### 8. The sky flickers while riding (new-9c, looking to the left)

Weight 0.53, seen 2 times at 2 places, first 2026-12-28 09:38, last 2026-12-28 15:37 UTC.

- Key: `flicker/sky-light`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=6967&lat=79918&autopilot=1&storm=0.3
- Again: `node tools/proof/loop.mjs --only=flicker/new-9c`
- Numbers: `{"look":"90 degrees to the left of the game's camera","kind":"riding","share":0.107,"worstSpot":0.63,"jump":10,"thing":"air","at":[32,40]}`

![](pictures/flicker-new-9c-riding.jpg)

### 9. The mountain far off flickers while riding (new-11c, looking to the right)

Weight 0.35, seen 1 time at 1 place, first 2026-12-28 15:37, last 2026-12-28 15:37 UTC.

- Key: `flicker/far-light`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=first&start=8580&lat=39822&autopilot=1&storm=0.8
- Again: `node tools/proof/loop.mjs --only=flicker/new-11c`
- Numbers: `{"look":"-90 degrees to the left of the game's camera","kind":"riding","share":0.3125,"worstSpot":0.19,"jump":8,"thing":"wholeView","at":[544,40]}`

![](pictures/flicker-new-11c-riding.jpg)

### 10. A hollow that holds the rider: 40 s without getting 8 m further

Weight 0.33, seen 1 time at 1 place, first 2026-12-28 12:51, last 2026-12-28 12:51 UTC.

- Key: `rides/stuck-face2-s5275-l1400`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=5279&lat=81210
- Again: `node tools/proof/loop.mjs --only=rides/face2-km05-keys`
- Numbers: `{"s":5279,"lat":81210,"what":"40 s without getting 8 m further","replay":{"who":"keys","from":{"s":5159.507572476286,"l":81231.67972287617,"v":10.434443132020533,"yaw":0.1077275590505451},"to":6159.507572476286,"seed":314596078},"path":["23.15s s5279.5 l81210.0 over snow -0.54 v0.0 snow","23.20s s52`

### 11. The ground depends on where one came from: apart after 9.0 s

Weight 0.3, seen 1 time at 1 place, first 2026-12-28 12:37, last 2026-12-28 12:37 UTC.

- Key: `rides/order-face1-s11100-l-125`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=11094&lat=39685
- Again: `node tools/proof/loop.mjs --only=rides/face1-km11-clumsy`
- Numbers: `{"s":11094,"lat":39685,"what":"apart after 9.0 s","apart":9,"first":"9219.612329260393,-6040.374475591529,1178.1890484890368","second":"9219.612328998197,-6040.374475629664,1178.1890488505896","rider":"clumsy"}`

### 12. Everybody falls here: 6 of 7 fall (impact)

Weight 0.2, seen 1 time at 1 place, first 2026-12-28 12:51, last 2026-12-28 12:51 UTC.

- Key: `rides/nobody-face2-s5275-l1250`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=5295&lat=81081
- Again: `node tools/proof/loop.mjs --only=rides/face2-km05-keys`
- Numbers: `{"s":5275,"lat":81060,"what":"6 of 7 fall (impact)","why":"impact","speed":21,"passed":"2 of 8 from 40 m further up"}`

### 13. A dead stop out of nothing: 18 to 5 m/s in 0.1 s

Weight 0.18, seen 1 time at 1 place, first 2026-12-28 12:49, last 2026-12-28 12:49 UTC.

- Key: `rides/stop-face3-s6225-l525`
- See it: https://voxelmafia.github.io/Snowboard-Pro-XR/?view=third&start=6184&lat=120332
- Again: `node tools/proof/loop.mjs --only=rides/face3-km06-careful`
- Numbers: `{"s":6226,"lat":120334,"what":"18 to 5 m/s in 0.1 s","replay":{"who":"careful","from":{"s":6021.576614875812,"l":120316.0592669431,"v":11.757664664648473,"yaw":0.25317385825328526},"to":7021.576614875812,"seed":793206624},"path":["10.65s s6215.0 l120333.9 over snow -0.13 v18.5 snow","10.70s s6216.4 `

## Gone

- The rider gets stuck until the game puts them elsewhere: cannot get going for 4 s and is put down elsewhere by the game (`rides/lifted-out-face2-s275-l25`, last seen 2026-12-28 09:49)
- The ground depends on where one came from: apart after 9.6 s (`rides/order-face1-s11225-l325`, last seen 2026-12-28 09:45)
- The ground depends on where one came from: apart after 3.3 s (`rides/order-face1-s7000-l-950`, last seen 2026-12-28 09:43)
- The ground depends on where one came from: apart after 0.0 s (`rides/order-face1-s11000-l-100`, last seen 2026-12-28 09:42)
- A hollow that holds the rider: 20 s without getting 8 m further (`rides/stuck-face1-s10250-l1075`, last seen 2026-12-28 09:40)
- The ground depends on where one came from: apart after 0.0 s (`rides/order-face1-s11025-l500`, last seen 2026-12-28 09:37)
- A hollow that holds the rider: 20 s without getting 8 m further (`rides/stuck-face2-s11250-l-975`, last seen 2026-12-28 09:34)
- The ground depends on where one came from: apart after 2.2 s (`rides/order-face1-s11150-l-125`, last seen 2026-12-28 07:02)
- The rider gets stuck until the game puts them elsewhere: cannot get going for 4 s and is put down elsewhere by the game (`rides/lifted-out-face3-s5300-l-1300`, last seen 2026-12-28 07:01)
- A hollow that holds the rider: 12 s without getting 8 m further (`rides/stuck-face2-s11925-l975`, last seen 2026-12-28 06:54)
- The ground depends on where one came from: apart after 8.1 s (`rides/order-face2-s9100-l-1200`, last seen 2026-12-28 03:50)
- A dead stop out of nothing: 15 to 7 m/s in 0.1 s (`rides/stop-face1-s475-l75`, last seen 2026-12-28 03:48)
- A hollow that holds the rider: 15 s without getting 8 m further (`rides/stuck-face1-s1375-l225`, last seen 2026-12-28 03:47)
- A hollow that holds the rider: 21 s without getting 8 m further (`rides/stuck-face1-s1125-l350`, last seen 2026-12-28 03:47)
- The ground depends on where one came from: apart after 2.7 s (`rides/order-face2-s11225-l500`, last seen 2026-12-28 03:36)
- The rider gets stuck until the game puts them elsewhere: cannot get going for 4 s and is put down elsewhere by the game (`rides/lifted-out-face3-s8125-l0`, last seen 2026-12-28 00:59)
- The rider jumps from one spot to another: moved 0.17 m along and 0.98 m up in one step at 20 m/s (`rides/jump-face2-s8350-l225`, last seen 2026-12-28 00:53)
- The rider hits something that is not there: fell over a rock that is not there (`rides/unseen-solid-face2-s5525-l975`, last seen 2026-12-27 23:46)
- A jump nobody can reach: none of 9 riders sent at it gets there (`rides/hit-shut-face2-s3250-l-1325`, last seen 2026-12-27 23:45)
- The rider jumps from one spot to another: moved 0.12 m along and 1.41 m up in one step at 12 m/s (`rides/jump-face1-s11725-l175`, last seen 2026-12-27 23:45)
- A hollow that holds the rider: 16 s without getting 8 m further (`rides/stuck-face1-s9700-l-1000`, last seen 2026-12-27 23:44)
- The rider gets stuck until the game puts them elsewhere: cannot get going for 4 s and is put down elsewhere by the game (`rides/lifted-out-face1-s6900-l1400`, last seen 2026-12-27 23:40)
- Everybody falls here: 6 of 7 fall (impact) (`rides/nobody-face2-s8450-l800`, last seen 2026-12-27 23:36)
- Everybody falls here: 7 of 7 fall (impact) (`rides/nobody-face3-s12175-l-1050`, last seen 2026-12-27 23:35)
- The rider gets stuck until the game puts them elsewhere: cannot get going for 4 s and is put down elsewhere by the game (`rides/lifted-out-face2-s4725-l1200`, last seen 2026-12-27 23:30)
- A jump nobody can reach: none of 9 riders sent at it gets there (`rides/hit-shut-face2-s11725-l1275`, last seen 2026-12-27 23:28)
- The rider gets stuck until the game puts them elsewhere: cannot get going for 4 s and is put down elsewhere by the game (`rides/lifted-out-face2-s11600-l1250`, last seen 2026-12-27 23:28)
- A hollow that holds the rider: 20 s without getting 8 m further (`rides/stuck-face2-s11700-l1450`, last seen 2026-12-27 23:28)
- A hollow that holds the rider: 15 s without getting 8 m further (`rides/stuck-face2-s4700-l1225`, last seen 2026-12-27 22:40)
- The rider jumps from one spot to another: moved 0.22 m along and -0.93 m up in one step at 28 m/s (`rides/jump-face1-s8300-l-425`, last seen 2026-12-27 22:30)

## Looks that broke off

- `solids/ride-1-1`: took too long
- `solids/ride-1-2`: took too long
- `solids/ride-1-3`: took too long
