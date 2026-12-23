# Asset provenance and licences

All 3D models in `apps/client/public/models/` are **CC0 (public domain)** packs by Kenney (https://kenney.nl),
taken from their OpenGameArt mirrors. Each pack's `License.txt` was checked. No attribution is required; credit is given here anyway.

| Pack | Used for |
|---|---|
| nature-kit | trees, rocks, logs, grass, bushes |
| platformer-kit | blocks, flag, spike blocks, snow pine |
| cube-pets | the 12 rider animals |
| mini-characters | robot rider |
| car-kit | kart, scooter |
| pirate-kit | palms, boats, barrels, crates, towers, sand rocks |
| food-kit, holiday-kit, city-commercial, city-industrial, fantasy-town, graveyard-kit, castle-kit, racing-kit, space-kit | props, vehicles, finish posts |

If you add a CC-BY asset, add a row here with author, source URL and licence, and list it in the in-game credits.
Not covered by a model (still built from primitives in `models.ts`): pyramid, anvil, chain, cloud, balloon, coral, shell, clock (`bird` uses the Cube Pets parrot). No CC0 or CC-BY pack that was found and checked had a match for these.
Stand-ins: skull = graveyard-kit skeleton, ice_crystal = platformer-kit jewel, gear_big = platformer-kit saw.
The in-game credits page is `services/api/legal/credits.*.md`; update it with this table.
- Map visuals (trackView.ts): corner-rounded terrain, grass lip + earth body, 3 parallax hill layers, clouds, near props, rounded-box obstacles.
