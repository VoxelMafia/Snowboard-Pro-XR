# Model credits

## rider.glb

The rider's jacket and pants are **Red Snowboard Outfit Style 1** by **CG StudioX**, fitted onto the
skeleton of **Superhero Male** from **Universal Base Characters** by **Quaternius**.

- Outfit source: https://www.cgtrader.com/3d-models/character/clothing/red-snowboard-outfit-style-1
  Bought under CGTrader's Royalty Free License (no AI), which allows use in a published game. The
  bought source files are not in this repository (kept locally in `asset/rider-outfit/`); only the
  converted game mesh is shipped.
- Skeleton source: https://quaternius.com/packs/universalbasecharacters.html, CC0 1.0. No
  attribution is required; it is given here anyway.
- Changes: `tools/build_rider_outfit.py` turns the outfit to the skeleton, lengthens the jacket to the
  knee, widens the pants, adds a neck collar, transfers skin weights from the base body, samples the
  textures into vertex colours (the game paints the colours) and reduces it to 9,000 triangles.
  `tools/build_rider.py` is the older all-CC0 rider built from the base body alone.
