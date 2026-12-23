# Content guide: entities, skins, weather

Everything the game draws (props, riders, vehicles, movers, markers) is described in one file:
`apps/client/src/game/modelManifest.json`. Code never hard-codes a model. A key with no entry keeps its built-in primitive model.

## 1. Add a model file
1. Put the pack (`.glb`, or `.gltf` + `.bin`) in a folder `packs/<pack>/`. Use CC0 or CC-BY only (see `assets/ASSETS.md`).
2. Reference it in the manifest as `"m": "<pack>/<file>"` (no extension).
3. Run `node apps/client/scripts/import-models.mjs <packs folder>`. It copies only referenced files to `public/models/` (plus their `Textures/`).
4. Check it: `pnpm --filter @inkwheel/client dev`, open `/preview-models.html?set=props|riders|vehicles|movers`.

## 2. Entity spec
Sections: `props`, `riders`, `vehicles`, `movers`, `misc`, `palettes`. Each key maps to:

| Field | Meaning |
|---|---|
| `m` | `pack/name`, or a list (one is picked per placement) |
| `h` / `w` / `l` | target height / width / length in metres (use `w`/`l` for flat things) |
| `anchor` | `bottom` (default), `center`, `top` |
| `x` `y` `ry` | offset and Y rotation |
| `hide` | name parts to hide (e.g. wheels) |
| `parts` | several models combined into one entity |
| `skins` | skin id → skin (below) |

### Add a new entity
- **Car:** add `vehicles.<body>` (front toward +z in the file; the game turns it). Then add a catalog item whose `assets.body` is `<body>`.
- **Character:** add `riders.<base>` (about 0.95 m tall), catalog item `assets.base`.
- **Obstacle / scenery:** add `props.<key>`; the track generator uses the key in `decorations[].model`.
- **Marker:** `misc.checkpoint`, `misc.finish_post`.
- **Mover visuals:** `movers.<visual>` (stretched models distort; the primitive box is used otherwise).

## 3. Skins
A skin changes a model without a new file; all parts optional:
```json
"skins": { "gold": { "tint": "#FFD54F", "materials": { "woodBark": "#444444" }, "texture": "/textures/foil.png", "emissive": "#332200" } }
```
Use it: catalog item `assets.skin = "gold"` for riders and vehicles (alongside `base` or `body`). The skin must exist on that entity.

### Rider colours
A rider's catalog `colors[0]` is applied as a soft tint (the colour blended toward white, so the model keeps its detail). A named skin overrides it.

## 4. Change content without a client build
The server config has `content.entities`: an override deep-merged over the bundled manifest at boot (objects merge, other values replace, `null` removes a key).
Edit it in the admin Config page, for example:
```json
{ "riders": { "fox": { "skins": { "ice": { "tint": "#9FD8FF" } } } } }
```
A brand-new model file still needs a client deploy (the file must exist in `public/models/`). Failure to load falls back to the bundled config.

## 5. Weather
Config `weather` (admin Config page; schema in `packages/config`):
- `enabled`, `types.<id>`: `frictionScale`, `dragK`, `windFx`, `gustFx`, `gustPeriod`, `windDir` (`random`/`head`/`tail`).
- `worldWeights.<world|default>.<id>`: Quick Play roll weights.
- Built in: rain, storm, snow, wind, fog (visual only), sandstorm.

Who picks: Quick Play rolls by world; events set `twist.weather` (id or `random`); a friends-room host picks in Host settings; **Ranked and World Tour are always clear**. Races in weather write **no best time or leaderboard entry**.
The server resolves the numbers and sends them with the room state, so the sim, server and replay check agree.

### Add a weather
1. Add `types.<id>` in config (and per-world weights).
2. Add a look in `apps/client/src/game/weatherFx.ts` (`LOOKS`), and name strings `weather.<id>` in `apps/client/scripts/i18n-extra.json`; run `python3 apps/client/scripts/build-i18n.py`.
3. Add the id to the admin event dropdown (`apps/admin/src/pages/LiveOps.tsx`).

## 6. Scenery, movers and markers
- **Track dressing:** each world's `props` list (`packages/catalog/src/worlds.ts`) is also scattered far behind the track by `trackView.buildDressing`, so the horizon is never empty. Add a key to a world's `props` to see it there.
- **Terrain:** ground pieces have a lighter top lip and darken with depth (vertex colours in `trackView.buildPiece`).
- **Movers:** `movers.log|rock|gear|pendulum_tip` models replace the plain box and are sized to the collider; platforms and pistons keep the box.
- **Markers and pickups:** `misc.checkpoint` (flag), `misc.finish_post`, `misc.pickup_star` (spinning star over each checkpoint; decoration only). `misc.pickup_coin` is defined for future collectibles.

## 7. Checks
`pnpm --filter @inkwheel/client test` verifies the manifest shape and the override merge. `/preview-models.html` (dev server only) shows a set of models.

## 8. Accounts and sign-in

- Guest, email + password (13+, verified by email link), Google and Discord (only when keys are in `.env`).
- Guests link an account from Settings > Account; progress moves with them. Signing in on a second device ends the first session.
- Password rules: 10-128 characters. Rate limits: 8 sign-ins/min, 10 sign-ups/h, 5 reset or verification mails/h per IP.
- Dev mail lands in the worker outbox (`/data/outbox` in the dev stack).
