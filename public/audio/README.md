# The game's sounds

To put in a clip of your own, save it as an MP3 under the name of the one it replaces. Nothing else needs changing.

| File | When | Made from |
| --- | --- | --- |
| `rail_scrape`, `rail_ring` | sliding on steel: the scraping gets higher with speed, the ring keeps its notes | recording 1 |
| `rail_on_1`, `rail_on_2` | the board comes down on steel (they take turns) | recording 1, with a wooden slap and a longer ring |
| `rail_off` | off the end of the steel | recording 1 |
| `wood_slide`, `wood_on` | along a fallen trunk, and getting on it | made in `tools/sounds/make.mjs` |
| `land_powder_1`, `_2` | landing in soft snow (they take turns) | made |
| `land_firm_1`, `_2` | landing on firm snow or ice (they take turns) | made |
| `land_big` | under both after a big drop | made |
| all others | riding, wind, take-off, the footage's own landings | Darius's GoPro footage |

- Loops (`rail_scrape`, `rail_ring`, `wood_slide`, `glide_groomer`, `carve_edge`, `powder_surf`, `crud_chatter`, `wind_rush`):
  two seconds or more of steady sound. The game weaves a longer loop without a seam from it (`src/audio/weave.ts`).
- Hits: the hit within the first hundredths of a second, or it comes late. How loud: peaks at about 0.8 of full, never pressed against the ceiling.
- Steel: little above 2 kHz (it soon hurts). Landings: little below 60 Hz (small speakers rattle).
- Which sound plays how loud: `src/audio/Contact.ts` (rails, landings) and `computeSoundMix` in `src/audio/SoundSystem.ts`.

Recording 1: "skateboard grinding on metal rail.wav" by 21100495, https://freesound.org/people/21100495/sounds/655371/,
Creative Commons 0 (free for any use, also sold). Kept in `tools/sounds/source`.
