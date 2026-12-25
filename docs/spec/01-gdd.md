
# Draw-your-wheel racer: Game Design Document

2026-12-18 · @Flix

## Overview

**Inkwheel** is a hybrid-casual 3D low-poly racing game for desktop and mobile browsers. Each racer draws a shape that instantly becomes their wheel, and redraws it any time mid-race to beat the terrain ahead. Races hold up to 8 racers, last 1 to 3 minutes, and fill empty slots with bots.

| Item | Decision |
|---|---|
| Platform | Web browser, desktop and mobile, portrait on phones and landscape on desktop and tablets. Not offered in the EEA or the UK |
| Genre | Hybrid-casual racing: one-thumb core, deep cosmetic and social meta |
| Core mechanic | Draw your wheel, redraw any time |
| Opponents | Real players fill a room of 8 first; bots fill every empty slot |
| Race length | 60 to 180 seconds, set per track |
| Launch content | 12 themed worlds, 5 tracks each (60 tracks) |
| Art | 3D low-poly, free-for-commercial-use packs first, code-built only where no pack fits |
| Business model | Free to play; ads and in-app purchases both switchable and tunable by server config |
| Fairness rule | Nothing earned or bought changes race performance. Every reward and every product is cosmetic |

### Pillars

- **Your doodle, your solution.** The shape you draw is the only performance variable in the game. A better read of the next obstacle wins, not a bigger wallet.
- **Readable in one second.** Each obstacle telegraphs the shape that beats it (round for flat, spiky for climbing, long and flat for water) so a first-time player learns by looking.
- **Always a full race.** A room never waits for players. Bots fill the grid in under 8 seconds, so every race starts with 8 racers.
- **Show off, never pay to win.** Riders, vehicles, ink trails and wheel effects carry the whole economy, and they look great on the podium.
- **Come back tomorrow.** Daily missions, a seasonal pass, ranked leagues and clans give a reason to return without adding power.

### Audience

The primary player is 13 or older (younger players join with a parent’s consent), plays in 3 to 10 minute sessions on a phone browser, and arrives from a link, a web game portal or a social clip. The secondary player is a desktop player on a portal who plays longer sessions and climbs ranked leagues.

### Originality

Inkwheel shares only the genre mechanic of a drawn wheel with existing games. Its name, characters, worlds, track layouts, art and UI are all original to this project.

### Related documents

This GDD sets the game’s rules. Four specs build on it with implementation detail:

- [Client UI spec](https://claude.ai/artifact/ArHeeTSGJvXqdoiDKRqmRd): navigation, pop-up queue, HUD, every screen, dialog and app state.
- [Backend and systems spec](https://claude.ai/artifact/QcAbAqEm4AkGjbeuD87xGn): services, data model, APIs, room lifecycle, chat, inbox, economy.
- [Live-ops and admin spec](https://claude.ai/artifact/Ry6GuisQ6iLu7dyiBe4TYs): admin panel, moderation, seasons, events, maintenance.
- [Privacy and compliance spec](https://claude.ai/artifact/1BsgznzV28FbjPT2zVksQJ): data, children’s rules, consent, retention, breaches.

## Core loop

One loop runs every 3 to 6 minutes: pick a mode, race, collect rewards, show them off, race again. Hybrid-casual titles in 2026 aim for 3 to 6 minute sessions with the meta becoming the main reason to return by day 3 to 5 ([Game Growth Advisor](https://gamegrowthadvisor.com/blog/2026-04-16-hybrid-casual-game-design-strategy-2026/)), so Inkwheel shows its meta from session 2 and the pass from day 3.

### Session loop

- **Home.** One big Race button, the equipped rider and vehicle on a turntable, mission and pass progress bars.
- **Pick a mode.** Quick Race, Ranked, World Tour (solo vs bots) or a Friends room.
- **Room fill.** Real players join for up to 8 seconds; bots take every empty slot. A 3 second countdown follows.
- **Race.** 60 to 180 seconds of drawing and redrawing.
- **Results.** Podium with all 8 riders in their cosmetics, then rewards: XP, coins, pass XP, mission progress, league points in Ranked.
- **Spend or move on.** A rewarded-ad doubler (when enabled), a chest to open, or Race again.

### Meta loop

| Cadence | What brings the player back |
|---|---|
| Every race | XP toward the next player level, coins, pass XP |
| Daily | 3 daily missions, a daily login gift, the daily shop rotation |
| Weekly | Weekly missions, the clan weekly goal, the weekly event track |
| Season (6 weeks) | A new battle pass, a ranked league reset, a new themed cosmetic line |

Seasons run 6 weeks because that is long enough to finish a pass by playing about 4 days a week and short enough to keep the shop fresh.

## Drawing and wheel physics

The drawn stroke becomes the wheel’s rim on the next physics tick, and its shape is the only thing that changes how fast a racer goes. The race is simulated in 2D (forward and up) and rendered in 3D, because a wheel only rolls in one plane and 2D physics is cheaper, easier to keep deterministic and easier to replay on the server.

### From stroke to wheel

- **Capture.** The player drags inside the drawing pad. Points are sampled every 4 px of movement, up to 256 raw points.
- **Validate.** A stroke shorter than 15% of the pad’s diagonal is ignored, so a stray tap never replaces a good wheel.
- **Simplify.** The stroke is resampled to evenly spaced points and reduced to at most 32 points (Ramer-Douglas-Peucker, tolerance 1% of the pad size). 32 keeps the shape recognisable and the collider cheap.
- **Normalize.** The axle sits at the centroid of the stroke. The shape is scaled so its farthest point is 1.0 m from the axle. Every wheel has the same reach and the same mass (4 kg), so only the shape matters, not how big someone drew it.
- **Quantize.** Every point is snapped to a 1/256 m grid so the client and the server build exactly the same collider.
- **Build.** The wheel is a compound body of capsules, one per segment, each 0.08 m in radius. This matches the look of an ink line and handles open, closed and self-crossing strokes without convex decomposition.

### Vehicle model

- One axle under the rider. A motor drives the axle at a fixed target speed of 3 turns per second with a fixed maximum torque.
- The chassis and rider hang from the axle and are kept upright by an angular spring, so a wild wheel shakes the rider but never flips them.
- Racers never collide with each other. They share the track as ghosts in separate lanes, which keeps races fair, removes griefing and lets each racer be simulated and verified on its own.

### Redrawing mid-race

- A racer can redraw any number of times. The new wheel replaces the old one on the next 60 Hz tick.
- The axle keeps its position and speed. If the new rim would sit inside the ground, the axle is lifted by the overlap so the wheel lands on the surface.
- A 0.25 second cooldown between wheel swaps stops scribble-spam from exploiting the lift.

### Why shapes matter

| Shape | Strong on | Weak on |
|---|---|---|
| Circle | Flat road, gentle slopes (fastest top speed) | Stairs, walls, water |
| Star or spiky gear | Stairs, steep climbs, walls with ledges | Flat road (bumpy, slow) |
| Long flat line or plank | Water and wide gaps (spans and skims) | Climbs, tight turns |
| Hook or L-shape | Grab-rails and overhang bars | Everything else |
| Small tight oval | Bounce pads and jumps (controlled spin) | Long flats |

Top speed on flat ground comes from rim smoothness: a circle turns motor speed into forward speed with almost no loss, while spikes waste energy lifting the axle. Each world’s obstacles are tuned so no single shape wins a whole track.

### Terrain behaviour

| Surface | Rule |
|---|---|
| Road | Friction 0.9 |
| Ice | Friction 0.05 |
| Mud and sand | Friction 0.9 plus a drag force that grows with how much rim is buried |
| Water | Buoyancy per submerged capsule plus drag. Long flat shapes float and skim, round shapes sink to the riverbed and crawl |
| Stairs and ledges | Plain geometry; spikes catch the edges |
| Bounce pads | Restitution 1.4 on contact |
| Conveyors | Surface velocity added to contact |
| Wind zones | A constant force on the chassis |

Water, mud and wind are custom forces written with plain arithmetic, so they stay deterministic on every device.

## Controls

The player only ever draws. The vehicle drives itself forward, so the whole game plays with one thumb or one mouse.

| Action | Phone and tablet | Desktop |
|---|---|---|
| Draw a wheel | Drag one finger in the drawing pad; lift to apply | Hold the left mouse button in the pad; release to apply |
| Cancel a stroke | Drag out of the pad before lifting | Press Esc or drag out of the pad |
| Quick-swap to a saved wheel | Tap one of 3 slots beside the pad | Press 1, 2 or 3 |
| Save the current wheel to a slot | Long-press a slot (0.5 s) | Shift plus 1, 2 or 3 |
| Emote | Tap the emote button, pick one of 4 | Press E, then 1 to 4 |
| Pause (World Tour only) | Pause button | Esc when no stroke is active |

### Layout

- **Phone, portrait:** track view on the top 65% of the screen, drawing pad on the bottom 35%, full width with a 16 px margin. The pad sits under the thumb.
- **Tablet and desktop, landscape:** the track fills the screen and a 320 px square pad sits in the bottom-right corner. Left-handed mode moves it to the bottom-left.
- **Drawing feedback:** the stroke draws in the player’s equipped ink with a 0.1 s fade-in. A ghost preview of the scaled wheel appears above the pad while drawing.

### Saved wheel slots

Saved slots let a player keep a circle, a gear and a plank ready and swap with one tap. They are purely a convenience: a saved wheel is the same as drawing that shape again. The slots reset at the end of each race so a race is always won by reading the track.

## Race flow and bots

Every race has the same five phases, and bots race by the same physics and rules as people. Bots get no speed boost, no rubber-banding and no shortcut; they differ from people only in how well and how fast they choose shapes.

### Race phases

| Phase | Length | What happens |
|---|---|---|
| Room fill | Up to 8 s (Ranked up to 15 s) | Players join; bots take the remaining slots when the timer ends or the room hits 8 |
| Intro | 3 s | Camera fly-over of the track; the pad is already live so players can draw a first wheel |
| Countdown | 3 s | 3, 2, 1. A racer with no wheel at GO gets a plain circle |
| Race | 60 to 180 s | Draw, redraw, finish. Positions update live |
| Wrap-up | Up to 20 s after the winner | Remaining racers keep going; at the limit they are ranked by distance covered |

### Rules during the race

- **Falling.** A racer who falls off the track respawns at the last checkpoint after 1.5 seconds. Checkpoints sit every 15 to 20 seconds of track.
- **Disconnect.** A bot of the racer’s own skill drives for them while they are away. They can rejoin the same race at any time until it ends and take control back at once. Outside Ranked they keep the placement and rewards the bot earns. In Ranked, a racer who is not back when the race ends counts as having left (see Leaving and reconnecting).
- **Idle.** A racer who draws nothing for 30 seconds is handed to a bot and earns no rewards for that race.
- **Ghost racing.** Racers never touch each other, so a position is only ever won by a better wheel at the right time.

### Leaving and reconnecting

A player can always come back to a race they dropped from, with no time limit, and only Ranked charges for leaving. In every mode a bot keeps driving the racer, so the other 7 racers never see an empty slot.

| Situation | What happens | Cost |
|---|---|---|
| Leaves the queue before the room locks | Removed from the room; the slot is open to others | None, in every mode |
| Connection drops after the room locks | A bot of the player’s skill drives; the client retries automatically and rejoins the moment it can | None if they are back before the race ends |
| Reloads the page or reopens the game mid-race | The client finds the active race on start-up and rejoins it straight from the loading screen | None if they are back before the race ends |
| Taps Leave race (Quick Race, event, Friends room) | A confirm dialog, then the bot drives to the finish | No rewards for that race |
| Taps Leave race (World Tour) | The race ends; nothing is recorded | None |
| Taps Leave race (Ranked) | A confirm dialog that shows the exact league point cost, then the bot drives to the finish | Leave penalty |
| Drops in Ranked and is not back when the race ends | Counts as leaving | Leave penalty |

- **Leave penalty (Ranked only):** the result is scored as 8th place (-18 LP) plus a further -10 LP, 28 LP in all. In Bronze, where finishing places never lose LP, leaving still costs 10 LP. LP never drops below 0 within Bronze III.
- **Room lock:** a room locks when the fill window ends and bots are added. Leaving before that point is free in every mode.
- **After the race:** a player who rejoins after the finish sees the results screen for that race. Rewards outside Ranked are paid for the placement the bot earned.

### Bots

A bot reads the next 30 m of track, picks the shape that suits it from a library of 40 hand-drawn wheels, and “draws” it with a human-like delay and a little shape noise. Five skill tiers cover beginners to top players.

| Tier | Reaction delay | Wrong-shape chance | Shape noise | Used for |
|---|---|---|---|---|
| Rookie | 1.4 to 2.0 s | 30% | High | First 3 races, World Tour world 1 |
| Casual | 0.9 to 1.4 s | 18% | Medium | New players, low ratings |
| Racer | 0.6 to 0.9 s | 10% | Medium | Middle ratings |
| Pro | 0.35 to 0.6 s | 5% | Low | High ratings, upper leagues |
| Ace | 0.25 to 0.35 s | 2% | Very low | Top league, World Tour three-star goals |

- Each bot’s tier is drawn around the room’s average rating, so a room has a spread of bots, not 7 copies.
- A new player’s first three races are tuned so they finish in the top 3 by placing Rookie bots, because an early win is the strongest day-1 retention moment.
- Bots carry generated names, random owned-looking cosmetics from the free catalog, and a small AI tag in the lobby and on the results screen. Players always know who is a bot, which keeps leagues and clan goals honest.
- Bots run on the server, so a bot can never be used by a cheating client.

## Matchmaking and room fill

A room always races with 8 racers: real players take as many slots as join during the fill window, and bots take the rest. With 3 real players in a room, 5 bots join; with 8 real players, none do.

### Modes

| Mode | Who you meet | Fill window | Rating used | Unlocks at |
|---|---|---|---|---|
| Quick Race | Real players near your skill, then bots | 8 s | Hidden skill rating | Level 1 (after the tutorial race) |
| Ranked | Real players in your league band, then bots | 15 s | League points plus hidden rating | Level 8 |
| World Tour | 7 bots, solo | None | None (bots set by track and star goal) | Level 1 |
| Friends room | Invited friends and clanmates, optional bot fill | Host starts when ready | None | Level 3 |
| Weekly event | Real players, then bots, on one featured track with a twist | 8 s | Hidden skill rating | Level 5 |

### How a room fills

- A player queues. The server places them in the open room with the closest average rating in their region, or opens a new room.
- The rating window starts narrow (plus or minus 100) and widens by 100 every 2 seconds, so a room still finds people during quiet hours.
- When the room reaches 8 players or the fill window ends, the server adds bots for every empty slot and locks the room.
- The server picks the track from the worlds every player in the room has unlocked, weighted toward tracks nobody in the room raced in their last 5 races.

### Skill rating

- Every player has a hidden Glicko-2 rating per mode family (casual and ranked). Glicko-2 handles players who play rarely better than Elo, which suits casual play.
- An 8-racer result is scored as 7 head-to-head results against the other racers. Results against bots count at half weight, so a mostly-bot room still moves the rating a little but cannot be farmed.

### Regions

Launch runs one region, Southeast Asia, from a server in Singapore. The race is checked by replaying inputs on the server, not by fast round trips, so players from farther away still race fairly. More regions open when a region’s queue regularly fills with fewer than 3 real players per room at peak time.

## The 12 worlds

Launch ships 12 themed worlds with 5 tracks each, 60 tracks in all. Worlds unlock by player level, each adds one new terrain rule, and the fifth track of each world is a longer finale that mixes everything learned so far.

| # | World | Unlocks at level | Track length | Terrain and obstacles | New idea it teaches |
|---|---|---|---|---|---|
| 1 | Meadow Run | 1 | 60 to 75 s | Grass road, rolling hills, low steps, shallow puddles, fence ramps | Circle for flats, gear for steps |
| 2 | Harbor Docks | 3 | 70 to 90 s | Water channels, floating crates, plank bridges, cargo ramps, tide pools | Long flat shapes float and skim |
| 3 | Red Canyon | 6 | 80 to 100 s | Stone stairs, steep switchbacks, mine-cart rail gaps, falling-rock zones | Spikes for climbs; falling and checkpoints |
| 4 | Frostpeak | 9 | 80 to 110 s | Ice sheets, deep snow, ski jumps, frozen lakes with cracking ice that drops to water | Low grip; bulky shapes for snow |
| 5 | Sunsand Dunes | 12 | 90 to 120 s | Soft sand, quicksand pits, dune ramps, side-wind gusts, buried ruins stairs | Drag surfaces; wind |
| 6 | Verdant Ruins | 15 | 90 to 120 s | Vine grab-rails over pits, temple stairs, river rapids, rolling logs | Hook shapes for grab-rails |
| 7 | Neon Rooftops | 18 | 100 to 130 s | Rooftop gaps, conveyor belts both ways, air vents that lift, stairwells, glass bridges | Conveyors and lift zones |
| 8 | Sugar Works | 21 | 100 to 130 s | Jelly bounce pads, sticky caramel, cookie stairs, candy conveyors, syrup rivers | Small ovals for bounce chains |
| 9 | Ember Forge | 24 | 110 to 140 s | Moving platforms over lava, rising pistons, metal grate stairs, hot-plate slopes | Timing; a fall costs a checkpoint |
| 10 | Skyhaven | 27 | 120 to 150 s | Floating islands, wide gaps, strong wind lanes, cloud bounce pads, rope bridges | Planks for gaps; wind |
| 11 | Coral Deep | 30 | 120 to 160 s | Sea surface swims, kelp beds (drag), bubble lifts, seabed stairs, shipwreck ramps | Choosing between surface and seabed routes |
| 12 | Clockwork Spire | 33 | 140 to 180 s | Turning gears, swinging pendulums, vertical ledge climbs, pistons, every earlier surface | Fast switching under pressure |

### Track rules

- Each track lists a target time for a good racer. Lengths above are those target times.
- No track section longer than 15 seconds favours one shape. This keeps the core decision coming every few seconds.
- Tracks 1 to 4 of a world end at 60 to 80% of the world’s top length; track 5 runs the full length.
- Coral Deep and Ember Forge introduce split routes: a high route and a low route that suit different shapes and reach the same checkpoint.

### World Tour stars

In World Tour each track awards up to 3 stars: finish top 3, finish first, and finish first against an Ace bot field. Stars unlock world chests (cosmetics and coins) and a world badge for the profile. Stars never gate multiplayer; levels do.

## Progression

Players progress on four tracks at once: player level, daily and weekly missions, the season pass and ranked leagues. None of them adds speed, grip or any other stat; each one pays out in cosmetics, currency, access to modes and worlds, or status.

### Player level

- Levels 1 to 50 at launch. Levels unlock modes (see Modes) and worlds (see The 12 worlds), and every level grants coins plus a cosmetic every 5 levels.
- XP needed to go from level n to n+1 is 300 + 60 x (n - 1). Reaching level 33 (all 12 worlds) takes about 39,000 XP, about 300 races or 12 to 13 hours of play: roughly 4 weeks at 30 minutes a day.
- After level 50, every 6,000 XP grants a Prestige Star, shown on the nameplate, and a Prestige chest.

| Source | XP |
|---|---|
| Finish a race | 100 |
| Placement bonus | 1st +60, 2nd +45, 3rd +30, 4th +15, 5th to 8th +0 |
| Daily mission | 50 each |
| Weekly mission | 250 each |
| First race with a friend each day | 100 |

### Daily and weekly missions

- **Daily:** 3 missions refresh at 00:00 in the player’s time zone. Each pays 150 coins, 150 pass XP and 50 XP. Finishing all 3 opens a daily chest. One free reroll a day; a second reroll by rewarded ad when ads are on.
- **Weekly:** 7 missions refresh every Monday. Each pays 400 pass XP, 250 XP and 300 coins.
- **Mission pool:** 60 templates at launch, such as finish 3 races, finish top 3 in Harbor Docks, cross 3 water sections without sinking, win using 5 wheels or fewer, race with a clanmate, earn 2 World Tour stars.
- Missions never require a purchase, an ad or a specific owned cosmetic.

### Season pass

Each 6-week season has one pass with 50 tiers on two tracks. The free track is good on its own; the premium Gold Pass adds a second reward on every tier.

| Item | Value |
|---|---|
| Tiers | 50, plus bonus tiers after 50 that pay 50 coins each |
| Pass XP per tier | 800 (40,000 for the full pass) |
| Pass XP sources | Race: 100 (+25 for a top 3); daily mission: 150; weekly mission: 400 |
| Time to finish | About 5 races a day plus missions, 4 days a week, for 6 weeks |
| Free track | 30 rewards: coins, 300 gems in total, 8 cosmetics, 1 season rider |
| Gold Pass track | 50 rewards: 2 legendary sets, 12 epics, emotes, 600 gems in total, season title |
| Unlock timing | The pass screen opens on day 3 of a player’s life; earlier pass XP is banked |
| Tier skip | 150 gems per tier, capped at 10 skips a week |

The pass opens on day 3 because hybrid-casual titles that show a pass before day 3 tend to convert worse ([Game Growth Advisor](https://gamegrowthadvisor.com/blog/2026-04-16-hybrid-casual-game-design-strategy-2026/)). Banking early pass XP means a new player still sees a head start.

### Ranked leagues

| League | Divisions | LP per division | Reset to at season end |
|---|---|---|---|
| Bronze | III, II, I | 100 | Bronze III |
| Silver | III, II, I | 100 | Bronze I |
| Gold | III, II, I | 100 | Silver II |
| Platinum | III, II, I | 100 | Gold III |
| Diamond | III, II, I | 100 | Platinum III |
| Master | One tier, open-ended LP | Open-ended | Diamond II |
| Legend | Top 500 Master players in the region | Open-ended | Diamond I |

- **LP per race:** 1st +30, 2nd +22, 3rd +15, 4th +8, 5th 0, 6th -6, 7th -12, 8th -18. Bronze never loses LP, so new ranked players are never punished while learning.
- **Promotion protection:** a player who just promoted cannot drop back for 3 races.
- **Season rewards:** a league badge, a league-coloured ink, and gems by peak league (Bronze 20 up to Legend 500). Rewards go by peak league in the season, so nobody is punished for playing late.
- **Ranked track pool:** 15 tracks per season, announced at season start, so ranked players can practise.

- **Leaving:** quitting a Ranked race, or dropping and not coming back before it ends, costs 28 LP (10 LP in Bronze). See Leaving and reconnecting.

## Economy and currencies

The economy runs on two permanent currencies, coins (earned) and gems (bought or earned slowly), plus one event currency that expires. Two currencies is the hybrid-casual norm and is the simplest model that still lets players earn premium items for free ([Game Growth Advisor](https://gamegrowthadvisor.com/blog/2026-04-16-hybrid-casual-game-design-strategy-2026/)).

| Currency | Earned from | Spent on | Notes |
|---|---|---|---|
| Coins | Races, missions, level-ups, chests, duplicate refunds | Common, rare and some epic cosmetics; daily shop; mission rerolls beyond the free one | Never sold directly for money, so coin prices stay honest |
| Gems | IAP, free pass track, league rewards, achievements, level milestones | Gold Pass, legendary items, tier skips, featured bundles, coin top-ups | All gem prices set in config |
| Event tickets | Weekly event races and event missions | The event shop for that event only | Expire 7 days after the event ends, with a 3-day warning |

### Coin income per race

| Placement | 1st | 2nd | 3rd | 4th | 5th to 8th |
|---|---|---|---|---|---|
| Coins | 60 | 45 | 35 | 25 | 15 |

### Target earning rate

A free player who plays 15 minutes a day (about 6 races and all 3 daily missions) earns about 750 coins a day: 180 from races, 450 from missions, about 120 from the daily gift and level-ups. At the prices below that player buys a common item every 2 days and a rare item every 5 to 6 days, which keeps the shop worth opening every day.

### Prices

| Rarity | Coin price | Gem price | Where it appears |
|---|---|---|---|
| Common | 1,500 | Not sold for gems | Shop, chests, free pass |
| Rare | 4,000 | 100 | Shop, chests, both pass tracks |
| Epic | 12,000 | 300 | Daily shop, pass, events |
| Legendary | Not sold for coins | 1,200 | Featured shop, Gold Pass, top league rewards |
| Season exclusive | Not sold | Not sold | Pass tiers only; never returns, which gives each season’s pass its pull |

### Chests

- Reward chests come from the daily mission set, World Tour stars, level-ups and the pass. They are free.
- The Shop sells two random chests, each opened once or ten at a time (ten cost the price of nine). The **Regular chest** costs coins (default 2,000; odds common 65, rare 27, epic 7, legendary 1; a ten holds at least one rare). The **Premium chest** costs gems (default 150; never a common: rare 55, epic 37, legendary 8; a ten holds at least one epic; a legendary is guaranteed once 40 items have passed without one, shown as a counter). Prices and odds are config (`economy.gacha`) and count as high-risk keys.
- Every chest shows its exact drop odds before it opens. A duplicate item is refunded in coins at 50% of its coin price, or 400 coins for items with no coin price.
- Random boxes exist only as the two Shop chests above. Their odds, prices, the ten-open guarantee and the pity counter are shown before purchase. Premium chests are closed to under-13 accounts and to accounts in limited mode, and gems themselves stay behind the existing monthly spend limit for minors. Everything else for sale is shown before purchase. Paid loot boxes are restricted or banned in some markets, so the region block list and the `economy.gacha.enabled` switch can turn the chests off per release.

### Sinks and inflation control

- The main coin sink is the catalog itself: 240 items at launch, about 1 million coins to own every coin-priced item.
- Each season adds about 40 items, which keeps a long-term player’s coins flowing out.
- Every reward amount, price and drop odd lives in server config, so the live team can rebalance without a client release.

## Cosmetics catalog

The launch catalog holds 240 cosmetic items in 9 slots and 5 rarities. Every item is visible to other racers in the race or on the podium, because a cosmetic nobody sees does not sell.

| Slot | Launch count | What it changes | Seen where |
|---|---|---|---|
| Rider | 24 | The character on the vehicle, with idle and cheer animations | Race, podium, profile |
| Vehicle | 24 | The chassis body that hangs from the axle | Race, podium |
| Ink | 40 | The colour and texture of the drawn wheel and the stroke in the pad | Race, pad |
| Trail | 30 | Particles behind the wheel | Race |
| Redraw burst | 20 | The effect when a new wheel snaps on | Race |
| Emote | 30 | Short animation and sound, 4 equipped | Lobby, race, podium |
| Victory pose | 12 | The rider’s pose on the podium | Podium |
| Nameplate frame | 30 | The frame around the name tag | Lobby, race, leaderboards |
| Profile banner | 30 | The banner behind the profile card | Profile, clan list |

Clan emblems are built from free parts (shape, symbol, colour) and are not sold.

### Rarities

| Rarity | Share of catalog | Visual rule |
|---|---|---|
| Common | 35% | Recolours and simple shapes |
| Rare | 30% | Distinct model or texture |
| Epic | 20% | Animated parts or animated ink |
| Legendary | 10% | Full themed set piece with unique sound and redraw burst |
| Season exclusive | 5% | Season theme, pass only |

### Sets

Items come in themed sets of rider, vehicle, ink and trail. Each of the 12 worlds has one launch set earned through its World Tour stars, and each season adds 2 legendary sets. Equipping a full set adds a matching nameplate glow, which rewards collecting without changing performance.

### Item data

Every item is one record in the catalog config: id, slot, rarity, set, source (shop, pass, chest, league, event, level, World Tour), coin price, gem price, season, release date, and its asset keys. The shop, pass and chests all read the same catalog, so adding an item never needs a client build unless it brings a new model.

## Configurable monetization

Ads and in-app purchases are both built in and both off-switchable from server config, per platform and per region, with no client release. The same build can run IAP-only on its own site, ads-only on a portal, or both.

### Config shape

```
{
  "ads": {
    "enabled": true,
    "provider": "google_h5",
    "rewarded": {
      "enabled": true,
      "placements": ["double_race_coins", "mission_reroll", "daily_chest_bonus", "shop_free_coins"],
      "dailyCap": 10
    },
    "interstitial": {
      "enabled": true,
      "everyNRaces": 3,
      "minSecondsBetween": 180,
      "skipFirstSessions": 2,
      "skipIfPayer": true
    }
  },
  "iap": {
    "enabled": true,
    "provider": "stripe",
    "products": "catalog/iap-products",
    "priceTier": "by_country"
  },
  "noAds": { "enabled": true, "product": "no_ads_forever" },
  "offers": { "starterPack": { "enabled": true, "showAfterRace": 5, "hoursAvailable": 48 } }
}
```

### Ad rules

- **Rewarded ads** are always opt-in. Placements: double the coins of the last race, reroll a mission, double the daily chest, and free coins in the shop (5 a day).
- **Interstitials** appear only between races, never in a race or during room fill. Default: after every 3rd race, at least 3 minutes apart, never in a player’s first 2 sessions, never for anyone who has made a purchase.
- **Providers:** an adapter interface with three implementations at launch: Google’s H5 Games Ads through the [Ad Placement API](https://developers.google.com/ad-placement/apis) on the game’s own site, and each portal’s own SDK when the game runs on that portal. Google’s API supports interstitial, preroll and opt-in rewarded placements, and rewards must have no value outside the game, which Inkwheel’s cosmetic-only rewards meet.

### IAP products

| Product | Price (USD base) | Contents |
|---|---|---|
| Gem pack S | 0.99 | 80 gems |
| Gem pack M | 4.99 | 450 gems |
| Gem pack L | 9.99 | 950 gems |
| Gem pack XL | 19.99 | 2,000 gems |
| Gem pack XXL | 49.99 | 5,200 gems |
| Starter pack (once) | 1.99 | 300 gems, 1 epic rider, 5,000 coins |
| Gold Pass | 9.99 or 950 gems | Premium track for the current season |
| Gold Pass plus 10 tiers | 19.99 | Gold Pass and 10 tiers unlocked |
| No ads (once) | 4.99 | Removes interstitials forever; rewarded ads stay optional for their rewards |
| Featured bundle | 4.99 to 19.99 | A legendary set at about 30% under its gem price |

These base prices sit inside the 2026 hybrid-casual ranges of $1 to 3 starter packs, $5 to 10 bundles and $8 to 20 passes ([Game Growth Advisor](https://gamegrowthadvisor.com/blog/2026-04-16-hybrid-casual-game-design-strategy-2026/)). Local prices come from a country price table in config, so Indonesia and other Southeast Asian markets get local price points.

### Payment providers

- **Own site:** Stripe Checkout, with server-side webhooks that grant items only after payment is confirmed.
- **Portals:** the portal’s own payment route where it offers one. On CrazyGames that is Xsolla, invite-only, and only signed-in players may buy ([CrazyGames docs](https://docs.crazygames.com/sdk/html5-v3/in-game-purchases)).
- Guests can play everything but must link an account before buying, so purchases are never lost.

### Fairness guardrails

- No product contains anything that changes race performance.
- Paid random rewards are limited to the Shop chests, with the guardrails above.
- A spending limit for players who state they are under 18 at sign-up: 50 USD a month by default, set in config.

## Social: friends and clans

Friends and clans give players people to race with and goals to share. Every social feature is about racing together or showing off, never about trading or gifting currency, which keeps the economy safe from abuse.

### Friends

- **Adding friends:** by friend code, by invite link, or from the results screen of a race you just shared with them. Players under 16 add friends by friend code only and cannot be found by name. Up to 200 friends.
- **Friends room:** the host invites up to 7 friends, picks a track from any world everyone has unlocked, and starts when ready. Empty slots can stay empty or fill with bots of a chosen tier.
- **Race together:** two to four friends can queue as a party into Quick Race. The party joins the same room, and the room fills as usual.
- **Presence:** online, in a race, in the shop, offline. A Join button appears when a friend’s room has space.
- **Friend bonus:** the first race each day with a friend gives both 100 XP.
- **Leaderboards:** each track shows a friends leaderboard of best times alongside the regional one.

### Clans

| Item | Value |
|---|---|
| Size | Up to 30 members |
| Unlocks at | Level 10 |
| Roles | Leader, 2 officers, members |
| Join rules | Open, request to join, or invite only; minimum level set by the leader |
| Clan level | Rises with clan points; each level unlocks an emblem part or banner |
| Weekly goal | A shared target of clan points; 3 reward tiers of coins and a clan-only cosmetic |
| Clan points | Each member earns clan points from races (10), top 3 finishes (+5) and missions (20 each) |
| Clan chat | Free text plus quick-chat presets; mute, block and report on every message |
| Clan race night | Officers can open a private room for up to 8 members, scored on a clan leaderboard |

- **Clan leagues:** every season, clans are grouped by clan level into leagues of 20 clans. Weekly clan points decide promotion and relegation. End-of-season rewards are a clan banner and an emblem frame for every member.
- **Safety:** every player can mute, block and report from any name tag, profile or message, and human moderators handle every report in the admin panel.

### Friends rooms and room codes

- **Room code:** every Friends room gets a 6-character code (letters and digits without 0, O, 1, I) and an invite link of the form inkwheel.yudi.page/r/CODE. Anyone with the code can join while there is a free slot.
- **Host:** the player who made the room. The host picks the track, the bot fill and the bot tier, and starts the race.
- **Host leaves:** host passes to the player who has been in the room longest. If the room is empty, it closes.
- **Between races:** the room stays together on a room screen with chat and a Race again button for the host. A room with no race started for 30 minutes closes.
- **Kick and lock:** the host can remove a player (they cannot rejoin that room for 10 minutes) and lock the room so the code stops working.

### Chat

Chat runs in seven places, and every one of them offers free text and quick-chat presets, on by default. Players under 16 type freely only in friend DMs and use quick-chat everywhere else, and every player under 18 chats only with a parent’s permission (see the Privacy and compliance spec). There is no automatic word filter. Safety comes from mute, block and report on every message, and human moderators acting on reports in the admin panel.

| Channel | Who can read and write | When it is open | History kept in the game |
|---|---|---|---|
| Friend DM | Two players who are friends | Any time | Last 200 messages per conversation |
| Pre-race room | Everyone in the room | From joining until the countdown starts | Cleared when the race starts |
| Post-race | Everyone who finished the race together | On the results screen, for up to 60 seconds | Cleared when the room closes |
| Friends room | Everyone in the room | While the room exists | Cleared when the room closes |
| Regional | All players whose country setting matches | Any time | Last 100 messages |
| Global | All players | Any time | Last 100 messages |
| Clan | Clan members | Any time | Last 500 messages |

- **During the race itself** only emotes are available, so nobody types while they should be drawing.
- **Regional channel:** one channel per country. The country is set from the connection at account creation and can be changed in Settings once every 30 days.
- **Message rules:** up to 200 characters, at most one message every 2 seconds per player, links shown as plain text and never clickable.
- **Quick-chat presets:** 24 phrases at launch (such as Good race, Rematch?, Nice wheel!), shown in each reader’s language.
- **Blocking:** a blocked player’s messages, emotes and friend requests are hidden everywhere, and the two are never placed in the same Friends room or party.

## Inbox and notifications

The game reaches players in three ways: an in-game inbox, browser push notifications and email. Each has its own opt-in, and none of them is required to play.

### Inbox

| Message type | Example | Claim | Expires |
|---|---|---|---|
| Reward | Season league rewards, pass rewards left unclaimed, compensation after an outage | Claim button grants the items | 30 days |
| Purchase receipt | Gem pack bought, with the amount and the order id | No claim; items already granted | 1 year |
| Announcement | New season, maintenance notice, event start | No claim | 14 days |
| Social | Friend request, clan invite, room invite | Accept or decline | 7 days |
| Moderation | Warning, mute or ban notice with the reason and end time | No claim | Kept while the sanction lasts |

The inbox holds up to 100 messages; the oldest read message that is not an unclaimed reward is dropped first.

### Browser push notifications

- **Opt-in:** asked only after the player does something push helps with: adding a first friend, joining a clan, or finishing their 5th race. The game first shows its own explanation; the browser’s permission prompt appears only if the player taps Turn on.
- **iPhone and iPad:** browser push works only once the game is added to the Home Screen, so on those devices the prompt explains how to add it first.
- **What is sent:** friend invites to a room, clan race nights starting, daily missions refreshed (once a day at most), season ending in 24 hours, rewards waiting. At most 2 pushes a day, none between 22:00 and 08:00 in the player’s time zone.

### Email

- **Who gets email:** only players with a linked account that has a verified email address.
- **Always sent:** purchase receipts, account deletion confirmations, sign-in and security notices.
- **Only with opt-in:** season start news, event announcements and a weekly progress summary. Every such email has a one-click unsubscribe.

## Accounts, safety and moderation

Every player starts as a guest and can link a sign-in later; moderation is done by people, with clear sanctions that the player can see.

| Topic | Rule |
|---|---|
| Account types | Guest (stored in the browser) and linked (Google, Apple or Discord). A guest who links keeps all progress. Players under 18 need a parent’s consent before online play, chat or purchases |
| More than one device | A linked account signs in on any device; one active race session at a time |
| Display name | 3 to 16 characters, letters, digits and underscore; one free change, then 500 gems per change. Names, clan names and clan descriptions that contain a banned word are refused when created or changed |
| Reporting | Contact support from Settings, Help, or by email to support@inkwheel.yudi.page. Report from any name tag, message, profile, clan or room, with a reason: cheating, harassment, hate, sexual content, personal information, spam, other |
| Who handles reports | Human moderators in the admin panel, oldest first, with the reported messages and race replay attached |
| Sanctions | Warning, chat mute (1 hour to 30 days), Ranked ban, name reset, clan disband, temporary ban (1 to 30 days), permanent ban |
| What the player sees | An inbox notice and a banner with the sanction, the reason and its end time |
| Appeals | One appeal per sanction from the notice; a different moderator decides |
| Account deletion | Self-serve in Settings; 30 days to change their mind, then the account and its personal data are erased. Delete now erases within 72 hours |
| Maintenance | Announced in the inbox and a banner 24 hours ahead. During maintenance, races already running finish, new races cannot start, and the game shows a maintenance screen with the expected end time |

## UX screens and flows

A new player is racing within 10 seconds of the page loading, with no sign-in and no menu. Everything else is reachable from Home in one tap.

### First-time flow

- **Load (under 5 s on 4G).** The first track and its assets load first; everything else streams in during the race.
- **Tutorial race (Meadow Run, track 1).** A hand shows how to draw a circle at the start, then a gear at the first steps, then a circle again on the flat. 7 Rookie bots. About 60 seconds.
- **First win.** Podium, confetti, first coins and first common rider. Then the age check (birth month and year); players under 18 enter a parent’s email for consent through Kids Web Services and race World Tour until the parent approves.
- **Name and rider.** Pick a display name (generated suggestion pre-filled) and one of 3 starter riders.
- **Home.** The Race button pulses. Missions and the shop appear after race 2; the pass after day 3.
- **Account link prompt.** After race 5, a soft prompt to link Google, Apple or Discord so progress is kept. Guests can keep playing without linking.

### Screens

| Screen | Purpose | Main elements |
|---|---|---|
| Home | Start a race | Race button with mode picker, rider and vehicle turntable, mission bar, pass bar, shop and event badges |
| Mode picker | Choose how to race | Quick Race, Ranked, World Tour, Friends room, Weekly event, each with its lock level |
| World Tour map | Solo progression | 12 worlds on one map, 5 tracks each, stars per track, world chest bars |
| Room fill | Show the race coming | 8 slots filling with names, cosmetics and AI tags, track name, fill timer |
| Race HUD | Play | Track view, drawing pad, 3 saved wheel slots, position, progress bar with all racers, emote button |
| Results | Reward | Podium, placement list, XP, coins, pass XP, LP, mission ticks, rewarded doubler, Race again |
| Locker | Customize | 9 slot tabs, set view, preview on a running track loop |
| Shop | Buy | Daily shop (6 items), featured bundles, gem packs, Gold Pass, no-ads |
| Season pass | Progress | 50 tiers, free and Gold rows, claim all, time left |
| Leagues | Ranked status | League badge, division LP bar, season rewards, top 100 leaderboard |
| Social | Friends and clan | Friends list with presence, invite link, clan home, clan goal, chat |
| Profile | Show off | Banner, frame, rider, stats (races, wins, best times, stars), badges |
| Settings | Comfort | Audio, graphics quality, left-handed pad, pad size, language, account, privacy |

### Design rules

- Every button is at least 48 by 48 px on touch screens.
- Any screen is at most 2 taps from Home.
- Only one pop-up offer may appear per session, and never between Race again and the next race.
- Languages at launch: English and Bahasa Indonesia, with every string in translation files so more can be added.

## Art and audio

Inkwheel looks like a bright toy world built from low-poly blocks, with the hand-drawn wheel as the one loose, inky element on screen. That contrast makes the player’s drawing the thing the eye goes to.

### Art direction

- **Style:** flat-shaded low-poly, soft gradient skies, one strong accent colour per world.
- **The wheel:** rendered as a thick extruded stroke with an ink shader (wobble edge, slight shine), so it always reads as drawn by hand against the blocky world.
- **Camera:** behind and to the side of the racer at 30 degrees, looking 12 m ahead, so the next obstacle is always in view while drawing.
- **Readability:** each obstacle type has one colour across all worlds (water blue, ice white-cyan, bounce pads pink, grab-rails yellow, hazards orange), so the right shape is readable at a glance.
- **Performance budget:** under 150 draw calls and 150,000 triangles on screen, textures in a shared atlas, 60 fps on a mid-range 2022 phone, 30 fps floor on low-end with the low quality preset.

### Asset sources

Assets come from free-for-commercial-use packs first. Code builds only what no pack covers.

| Need | Source | License |
|---|---|---|
| Track pieces, ramps, barriers | [Kenney Racing Kit](https://www.kenney.nl/assets/racing-kit) (110 files) | CC0 |
| Toy vehicle bodies | [Kenney Toy Car Kit](https://kenney.nl/assets/toy-car-kit) | CC0 |
| Nature, buildings, props for worlds | [Quaternius LowPoly Bundle](https://quaternius.itch.io/quaternius-lowpoly-bundle) (17 packs, 250+ models, also free individually on the creator’s site) | CC0 |
| Rider animations | [KayKit Character Animations](https://opengameart.org/content/kaykit-character-animations) (29 animations including dance and cheer) | CC0 |
| UI sounds | [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds) (100 files) | CC0 |
| Drawn wheel, ink shaders, trails, redraw bursts | Code-built in shaders and particles | Own work |
| Track layouts, obstacles with physics (stairs, gears, pistons) | Code-built from pack meshes and primitives | Own work |
| Riders that need a unique look | Pack models recoloured and kitbashed | CC0 base |

Every imported file is logged with its source page and license in an asset manifest that ships with the build, and the credits screen thanks each creator even where CC0 does not require it.

### Audio

- **Music:** one looping track per world plus a menu theme, chosen from CC0 music; where no CC0 track fits, a short loop is composed with a code-driven tracker. Music ducks by 40% during the countdown.
- **Sound effects:** pencil-scratch on every stroke (pitch follows stroke speed), a pop when the wheel snaps on, surface-specific rolling loops (grass, wood, ice, water, metal), splash, bounce and checkpoint chimes.
- **Mix:** the stroke sound sits on top of everything, because it confirms the core action.

## Tech architecture and netcode

Inkwheel is TypeScript end to end: one shared simulation package runs the same physics in the browser and on the server. This is the reason for the stack: a deterministic shared sim lets the server replay every race and catch cheats without fast round trips.

The client sends only wheel shapes and gets back snapshots; the game server’s own sim decides every result, and both servers share one data layer.

### Stack

| Layer | Choice | Why |
|---|---|---|
| 3D rendering | Babylon.js 9 (WebGL2, WebGPU where available) | Full 3D engine with glTF loading, particles and good mobile performance; already used in Forgeward and Coinroad |
| UI | React overlay on the canvas | Menus, shop and social screens are forms and lists, which React handles better than a 3D engine |
| Physics | Rapier 2D, the cross-platform deterministic build (`@dimforge/rapier2d-deterministic`) | Rapier ships a build that guarantees identical results across platforms ([Rapier README](https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-deterministic@0.19.3/README.md), [determinism guide](https://rapier.rs/docs/user_guides/javascript/determinism)) |
| Shared sim | `@inkwheel/sim` package: track loader, wheel builder, terrain forces, bot brain, fixed 60 Hz step | Same code on client and server |
| Real-time server | Node.js 26 with [Colyseus 0.18](https://docs.colyseus.io/) rooms | Rooms, matchmaking and queues built in; typed messages shared with the client |
| HTTP API | Fastify | Accounts, catalog, shop, pass, missions, clans, config |
| Auth | Better Auth: guest accounts plus Google, Apple and Discord sign-in | Guests play at once; linking keeps progress |
| Database | PostgreSQL | Players, inventory, purchases, clans, seasons, events |
| Cache and live data | Valkey | Sessions, matchmaking pools, leaderboards (sorted sets), presence, config cache |
| Payments | Stripe Checkout and webhooks; portal adapters | Items granted only after the server confirms payment |
| Hosting | Docker Compose on a VPS in Singapore; static assets on a CDN | Low latency for Southeast Asia, one box to run at launch |
| Build | Vite, pnpm workspaces monorepo | Fast builds, shared packages |

### Determinism rules

- Client and server pin the exact same Rapier version.
- Wheel points are quantized to a 1/256 m grid and sent as integers.
- The sim never calls `Math.sin`, `Math.cos` or other transcendental functions; angles in track data are precomputed and stored as numbers. Rapier’s guide warns these functions are not deterministic across platforms.
- Bodies are always created in the same order, and every racer is simulated in its own world, so racers cannot affect each other.

### Netcode

- **Local first.** The client simulates its own racer at 60 Hz the moment the player lifts their finger, so drawing feels instant whatever the ping.
- **Inputs only.** The client sends one small message per wheel: the tick number and up to 32 quantized points (under 100 bytes).
- **Server authority.** The server runs every racer’s sim in real time, bots included, and applies each wheel at the tick the client stamped, if that tick is no more than 250 ms old. An older input is applied at the server’s current tick, and the client is told to replay from there.
- **Snapshots.** The server sends 10 snapshots a second with each racer’s position, angle, wheel id and checkpoint. Clients show other racers 100 ms behind, smoothly interpolated. New wheel shapes are sent once and cached by id.
- **Reconciliation.** Every 60 ticks the client and server compare a hash of the racer’s state. On a mismatch the client snaps to the server state, which happens only after packet loss or tampering.
- **Result.** Finish times come only from the server’s sim, never from the client.

### Data and config

- Every tunable number in this document (rewards, prices, odds, ad rules, bot tiers, LP tables, mission pool) lives in versioned config rows in PostgreSQL, cached in Valkey and fetched by clients at start-up.
- Tracks are data files (terrain profile, obstacle list, checkpoints, decoration placement), so new tracks ship without a client release unless they add a new obstacle type.

## Anti-cheat

The server decides every result, every reward and every purchase, so a modified client can change only what its own screen shows. The checks below catch the rest.

| Threat | Defence |
|---|---|
| Faking a finish time or position | Results come only from the server’s sim of the player’s inputs |
| Speed hacks (running the client clock fast) | Input ticks more than 250 ms ahead of the server clock are rejected; repeated cases flag the account |
| Impossible wheels | Server rejects strokes with more than 32 points, points outside the pad bounds, strokes under the minimum length, or swaps faster than the 0.25 s cooldown |
| Scripted drawing (a bot drawing for the player) | Flags patterns no hand makes: perfect shapes in under 50 ms, identical point lists across many races, reaction times under 120 ms. Flagged accounts go to review, not to an automatic ban |
| Editing coins, gems or items | Inventory and balances live only on the server; the client receives read-only copies |
| Fake purchases | Items are granted only from payment provider webhooks verified on the server |
| Ad reward abuse | Rewards granted only on the ad provider’s completed-view callback; daily cap of 10 |
| Rating farming with alt accounts | Results against bots count half; repeated rooms with the same small group of accounts are flagged; ranked unlocks at level 8 |
| Toxic names and chat | Banned-word check on display names, clan names and clan descriptions when they are created or changed; no automatic chat filter; report, mute and block everywhere, with human moderators acting on reports |

- **Shadow queue:** confirmed cheaters keep playing but only meet other flagged accounts and bots, which slows down cheat developers testing a new hack.
- **Replays:** the last 50 races of every account are stored as input logs (a few KB each), so a reported race can be replayed exactly by support.

## Analytics and KPIs

The launch decision rests on day-1 and day-7 retention; monetization is tuned only once retention holds. Targets sit near the top quartile of the 2026 market and the hybrid-casual category figures ([Game Growth Advisor](https://gamegrowthadvisor.com/blog/2026-04-16-hybrid-casual-game-design-strategy-2026/)).

| KPI | Soft-launch gate | Launch target | Benchmark it is based on |
|---|---|---|---|
| Day-1 retention | 30% | 38% | Top-quartile D1 is 25 to 27% on Android and 31 to 33% on iOS |
| Day-7 retention | 12% | 18% | Hybrid-casual category about 20%; 18% is a common threshold for paid user acquisition |
| Day-30 retention | 5% | 8% | Hybrid-casual category about 10% |
| Average session | 4 min | 5 min | Typical 3 to 6 minutes |
| Races per daily player | 6 | 9 | Design target: 15 minutes a day |
| Tutorial completion | 85% | 92% | Design target |
| Blended ARPDAU | 0.05 USD | 0.15 USD | Hybrid-casual range 0.15 to 0.50 USD; browser play starts lower |
| Payer conversion | 1% | 2.5% | Design target |
| Real players per room (peak) | 2 | 4 | Design target for multiplayer feel |

### Events tracked

- **Funnel:** page_load, first_frame, tutorial_start, tutorial_step, tutorial_complete, first_race_complete, account_linked.
- **Race:** race_start (mode, track, real players, bots), wheel_drawn (shape class, time since last), fall, checkpoint, race_end (placement, time, wheels used, disconnects).
- **Economy:** currency_earned and currency_spent (source, amount), item_acquired, chest_opened.
- **Monetization:** offer_shown, purchase_started, purchase_completed, ad_requested, ad_shown, ad_rewarded.
- **Social:** friend_added, party_formed, clan_joined, clan_goal_tier.
- **Health:** fps buckets, load time, disconnect rate, desync count.

### Pipeline

Clients send batched events to the API every 30 seconds and on page hide. Events land in a partitioned PostgreSQL table and are read in Metabase dashboards. Every event carries the config version, so the effect of each tuning change can be measured. A/B tests are config variants assigned by player id hash.

## Milestone roadmap to launch

Thirteen milestones in six phases take Inkwheel from a first rolling doodle to a global launch. The order follows risk: the drawing physics and the deterministic sim are proven first, because every other system depends on them.

Each gate is a test, not a date: a phase starts only when the gate before it passes.

### Milestones

- **M1 Wheel physics prototype.** Drawing pad, stroke-to-wheel pipeline, vehicle model and a test track with every surface type. Done when blind testers pick the right shape for an obstacle at least 70% of the time.
- **M2 Deterministic shared sim.** The `@inkwheel/sim` package on Rapier’s deterministic build. Done when 1,000 recorded races replay to identical state hashes in Chrome, Safari and Firefox on desktop and mobile, and in Node.
- **M3 Race loop against bots.** Meadow Run’s 5 tracks, all 5 bot tiers, tutorial, results screen, World Tour stars for world 1.
- **M4 Multiplayer rooms.** Colyseus rooms, the 8-slot fill with bots, snapshots and interpolation, reconnect, server-checked results, parties.
- **M5 Accounts and economy.** Guest and social sign-in, coins, gems, inventory, locker, daily shop, catalog config with the first 80 items.
- **M6 Meta progression.** Player levels, daily and weekly missions, the season pass, chests with shown odds, World Tour map.
- **M7 Worlds 2 to 12.** 55 more tracks, every new terrain rule, art and music for each world, the full 240-item catalog.
- **M8 Social and ranked.** Friends, presence, friends rooms, clans with goals and clan leagues, ranked leagues and leaderboards.
- **M9 Monetization.** Ad and payment adapters, Stripe webhooks, portal adapters, starter pack, Gold Pass, no-ads, country price table, all switchable by config.
- **M10 Live ops tools.** Event tracking and dashboards, anti-cheat flags and shadow queue, admin panel for config, seasons, events and player support.
- **M11 Hardening.** Performance on low-end phones, load test to 2,000 concurrent racers, English and Bahasa Indonesia, accessibility pass.
- **M12 Soft launch.** Own site plus one web portal, in Indonesia, the Philippines and Malaysia, close to the Singapore server. Runs until the soft-launch gates in Analytics and KPIs hold for 2 weeks in a row.
- **M13 Global launch.** Season 1 starts, more portals, more languages and regions as queues grow.

## Sources

- [Game Growth Advisor: hybrid-casual game design strategy 2026](https://gamegrowthadvisor.com/blog/2026-04-16-hybrid-casual-game-design-strategy-2026/)
- [Rapier JavaScript determinism guide](https://rapier.rs/docs/user_guides/javascript/determinism)
- [Rapier deterministic build README](https://cdn.jsdelivr.net/npm/@dimforge/rapier3d-deterministic@0.19.3/README.md)
- [Colyseus documentation](https://docs.colyseus.io/)
- [Google Ad Placement API](https://developers.google.com/ad-placement/apis)
- [CrazyGames in-game purchases](https://docs.crazygames.com/sdk/html5-v3/in-game-purchases)
- [Kenney Racing Kit](https://www.kenney.nl/assets/racing-kit), [Kenney Toy Car Kit](https://kenney.nl/assets/toy-car-kit), [Kenney Interface Sounds](https://kenney.nl/assets/interface-sounds)
- [Quaternius LowPoly Bundle](https://quaternius.itch.io/quaternius-lowpoly-bundle)
- [KayKit Character Animations](https://opengameart.org/content/kaykit-character-animations)
