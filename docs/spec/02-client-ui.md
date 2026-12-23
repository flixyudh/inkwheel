
# Inkwheel: Client UI spec

2026-12-21 · @Flix

This spec covers every screen, overlay and state of the Inkwheel web client. Game rules live in the [Game Design Document](https://claude.ai/artifact/KGTBDdpEnYAfiWbrQKvaBe).

## Scope and conventions

The client is one TypeScript web app: a Babylon.js 9 canvas for the 3D world and a React overlay for every menu, HUD element and dialog. React never draws inside the canvas, and Babylon never draws menus.

### Stack

| Concern | Choice | Reason |
|---|---|---|
| Language | TypeScript, strict mode | One language with the server and the shared sim |
| 3D | Babylon.js 9 | Chosen in the GDD |
| UI | React with function components | Menus, lists and forms |
| UI state | Zustand stores, one per domain (session, nav, race, chat, inbox, shop, social) | Small, readable from Babylon code without React |
| Server data | TanStack Query for HTTP data with cache keys per resource | Caching, retries, background refresh |
| Real-time | Colyseus client SDK for rooms; one extra WebSocket for chat, presence and inbox pushes | Rooms come and go; chat and presence stay connected |
| Styling | CSS Modules plus CSS custom properties for tokens | No runtime cost, themeable |
| Translations | i18next with JSON files per language | English and Bahasa Indonesia at launch |
| Build | Vite, code-split per screen | Fast first load |
| Tests | Vitest for logic, Playwright for flows on Chrome, Safari and Firefox, desktop and mobile sizes | Covers the browsers the game ships on |

### Folder layout

```
apps/client/src/
  app/          boot, shell, layer host, router
  game/         Babylon scene, camera, racer views, track loader
  hud/          race HUD components
  screens/      one folder per screen (home, shop, locker, ...)
  modals/       one folder per dialog
  popups/       pop-up queue and its items
  chat/ inbox/ social/ shop/ pass/ leagues/ clans/
  net/          API client, Colyseus client, realtime socket
  stores/       Zustand stores
  ui/           design system components and tokens
  i18n/         en.json, id.json
```

### Conventions

- Every screen is a lazy-loaded module with one default export and a `screen.meta.ts` file listing its route, required data and analytics name.
- Every string comes from i18n keys named `screen.element.state`, for example `shop.buy.confirm`.
- Every network call goes through `net/api.ts`, which adds the session token, retries idempotent calls 3 times with backoff (0.5 s, 1 s, 2 s) and maps errors to the copy catalog.
- No screen reads another screen’s store. Shared data lives in domain stores.

## App shell and layers

The page is one full-screen Babylon.js canvas with React layers stacked above it. Each layer is a separate portal root, so a toast can never end up under a dialog and the HUD can never cover a system overlay.

The canvas keeps rendering under menus at 30 fps (the Home turntable, the World Tour map) and at full rate in races. While a screen fully covers the canvas, rendering pauses to save battery.

### Shell responsibilities

- Mount the canvas once and keep it alive for the whole session; scenes swap inside it.
- Own the layer roots and the router.
- Keep the realtime socket and the session alive across screens.
- Lock orientation hints: phones show a rotate prompt in landscape only on screens that need portrait (the race); menus work both ways.
- Handle page visibility: when the tab is hidden, the client pauses rendering and audio; in a race the server’s bot keeps driving if the tab stays hidden for more than 5 seconds, and the player takes control back on return.

## Navigation

Navigation is a stack of screens with Home always at the bottom. A screen is pushed on top, Back pops it, and the browser’s own Back button and URL stay in step with the stack so links and refreshes land in the right place.

### Routes

| Route | Screen | Needs sign-in or data | Notes |
|---|---|---|---|
| `/` | Home | Session (guest is fine) | Stack root |
| `/play` | Mode picker | Session |  |
| `/tour` | World Tour map | Session |  |
| `/tour/:worldId` | World Tour world | Session |  |
| `/race/:raceId` | Race | Active room seat | Not kept in history; Back opens the leave dialog |
| `/results/:raceId` | Results | Race finished | Replaces `/race` in history |
| `/r/:code` | Friends room join | Session | Deep link from invite links |
| `/room/:roomId` | Friends room | Room seat |  |
| `/locker` and `/locker/:slot` | Locker | Session |  |
| `/shop` and `/shop/:tab` | Shop | Session | Tabs: daily, featured, gems, pass |
| `/pass` | Season pass | Session, day 3 or later | Before day 3 shows a locked teaser |
| `/leagues` | Leagues | Level 8 |  |
| `/social`, `/social/friends`, `/social/dm/:playerId` | Friends and DMs | Session |  |
| `/chat/:channel` | Regional or global chat | Session |  |
| `/clan` and `/clan/:clanId` | Clan home or another clan | Level 10 for own clan |  |
| `/inbox` and `/inbox/:messageId` | Inbox | Session |  |
| `/profile/:playerId` | Profile | Session | `me` for your own |
| `/settings` and `/settings/:section` | Settings | Session | Sections: audio, graphics, controls, language, account, privacy, notifications |
| `/legal/:doc` | Privacy policy, terms, credits | None | Works signed out |

### Stack rules

- **Push:** opening a screen from Home or from another screen pushes it. The stack holds at most 5 screens; pushing a 6th drops the one above Home.
- **Replace:** moving between tabs of one screen replaces, so Back leaves the screen rather than walking back through tabs.
- **Reset:** starting a race clears the stack to Home, then pushes the race. After the race the results screen replaces it, and Race again goes straight back to room fill.
- **Back:** the on-screen back arrow, the browser Back button, Android’s back gesture and Esc (when no modal and no stroke is open) all pop one level. On Home, Back does nothing, so a player never leaves the site by accident.
- **Deep links:** a link to a screen the player has not unlocked opens Home with a toast that names the unlock level. A link to a room that is full or closed opens Home with the matching message from the copy catalog.
- **Blocked navigation:** while a purchase is in progress or a race is running, nav actions other than the leave dialog are disabled.

### Data loading per screen

Each screen declares the queries it needs in `screen.meta.ts`. The router starts those queries when navigation begins, shows the screen’s skeleton immediately, and swaps in content as data arrives. A screen whose data fails to load shows an inline error with Retry, never a blank page.

## Pop-up queue

Every pop-up that the game shows on its own goes through one queue, so the player sees at most one at a time, never during a race and never between Race again and the next race. Dialogs the player opens themselves, like a purchase confirm, skip the queue.

### Priorities

| Priority | Kind | Examples | Can wait |
|---|---|---|---|
| P0 | System | Maintenance starting, update required, sanction notice, session ended on another device | Never; shown at once and pauses the queue |
| P1 | Reward | Level up, league promotion, season-end rewards, pass tier claimed, chest from missions | Up to the next Home visit |
| P2 | Social | Room invite from a friend, clan invite | 2 minutes, then becomes an inbox message |
| P3 | Feature | New mode unlocked, pass opens on day 3, push notification opt-in, account link prompt | Next session |
| P4 | Offer | Starter pack, featured bundle, rewarded-ad offer | Dropped if not shown this session |

### Rules

- The queue is checked when the player lands on Home or Results, and 1 second after the previous pop-up closes.
- Highest priority first; within a priority, oldest first.
- At most one P4 offer per session, and only after the player’s 3rd race of the session.
- At most one P3 per session.
- Nothing from P1 to P4 shows on the race, room fill, Friends room or any purchase screen.
- A pop-up the player closes with X is not shown again that session. An offer closed 3 times is hidden for 7 days.
- Server-driven pop-ups (sanctions, maintenance, rewards) arrive over the realtime socket and enter the queue with the priority the server sets.

### Data model

```
type PopupPriority = 0 | 1 | 2 | 3 | 4;

interface PopupItem {
  id: string;              // unique, used to de-duplicate
  kind: string;            // 'level_up', 'starter_offer', ...
  priority: PopupPriority;
  createdAt: number;       // ms since epoch
  expiresAt?: number;      // dropped after this
  payload: unknown;        // props for the pop-up component
  source: 'client' | 'server';
  onExpire?: 'drop' | 'to_inbox';
}

interface PopupQueueState {
  items: PopupItem[];
  showing: PopupItem | null;
  shownThisSession: Record<string, number>; // kind to count
  push(item: PopupItem): void;
  next(): void;            // called on Home, Results and after close
  dismiss(id: string, reason: 'x' | 'action' | 'expired'): void;
}
```

Every pop-up kind is registered in `popups/registry.ts` with its component, priority, per-session cap and analytics name, so adding a kind is one entry.

## App states

The client runs one top-level state machine. A player only reaches the menus after the session, the client version, maintenance and sanctions have all been checked, and a lost connection never ends a race.

The three blocking screens come from one config response, so a single request at start-up decides whether the player can play.

| State | Entered when | What the player sees | Leaves when |
|---|---|---|---|
| Boot | Page opens | Logo, progress bar | Shell and config script loaded |
| Session check | Boot done | Progress bar | A valid session is found, a guest session is made, or the token is refreshed |
| Config check | Session ready | Progress bar | `GET /v1/boot` answers; it carries the minimum client version, maintenance state, sanctions and feature flags |
| Banned | Boot response holds an active account ban | Full-screen notice with reason, end time and Appeal | Ban ends (checked on reload) |
| Maintenance | Boot response says maintenance is on | Full-screen notice with the end time and announcement | Next check finds maintenance over |
| Update required | Client version is below the minimum | Full-screen notice with Reload | Reload |
| Loading | Checks pass | Tutorial track (first session) or Home assets loading | Assets for the first screen are ready |
| Ready | Loading done | Menus and races | Connection lost, session replaced, maintenance starts |
| Reconnecting | Realtime socket or room connection lost | System overlay: Reconnecting... In a race, a bot drives and the overlay is a small banner instead | Socket back (resubscribe to chat, presence, inbox; rejoin the active race if one exists) |
| Session replaced | Server ends this session because the account signed in elsewhere | Dialog, then Boot | OK |

**Region blocked:** when `/v1/boot` reports that the player’s country is not offered (the EEA and the UK), the client shows a full-screen notice “Inkwheel isn’t available in your country yet” with links to the privacy policy and terms, and goes no further. No account is created.

### Reconnect behaviour

- Retries with exponential backoff: 0.5 s, 1 s, 2 s, 4 s, then every 8 s, without limit, while the tab is visible.
- The browser’s `online` event triggers an immediate retry.
- On reconnect the client calls `GET /v1/session/active-race`; if a race is still running, it rejoins the room and resumes control at the next tick.
- A maintenance start during Ready shows the P0 notice; a running race is allowed to finish before the maintenance screen appears.

## Race HUD

The HUD shows only what helps the next decision: where you are, what is coming, and the pad. Everything else stays off screen during the race.

### Elements

| Element | Content | Updates |
|---|---|---|
| Position badge | Current place, for example 3/8 | On every snapshot (10 a second) |
| Progress bar | A horizontal track line with a dot per racer in their nameplate colour; your dot larger; checkpoints as ticks | On every snapshot |
| Timer | Race time, mm:ss.t | Every frame |
| Next obstacle hint | Icon of the next obstacle type (water, stairs, ice, ...) 30 m ahead, coloured as in the GDD’s readability rule | When the obstacle enters the 30 m window |
| Drawing pad | Square or full-width pad with the stroke in the player’s ink, and the scaled wheel preview above it while drawing | While drawing |
| Saved wheel slots | 3 slots with the saved wheel’s thumbnail; empty slots show a plus | On save |
| Emote button | Opens a radial of the 4 equipped emotes | On tap |
| Pause or Leave button | World Tour: pause menu. Other modes: Leave race dialog | On tap |
| Connection icon | Hidden when fine; amber when latency is over 250 ms; red and pulsing while reconnecting | Every second |
| Countdown | 3, 2, 1, GO in the centre | Countdown phase only |
| Respawn notice | Checkpoint flash and a 1.5 s ring | On fall |
| Finish banner | Your place and time; the other racers keep going behind it | On finish |
| Wrap-up timer | Seconds left before the race closes, shown after the winner finishes | Wrap-up phase |

### Phone, portrait

- Top bar (56 px): position badge left, timer centre, Leave button right.
- Below it: the progress bar across the full width, 24 px tall.
- Track view fills down to 65% of the screen height. The next obstacle hint sits in its top-right corner.
- Bottom 35%: the drawing pad, full width with 16 px margins. The 3 saved slots sit in a column on the pad’s right edge, 56 px each; the emote button sits above the slots.
- Safe areas: all elements respect `env(safe-area-inset-*)` so notches and home bars never cover the pad.

### Desktop and tablet, landscape

- Top bar: position badge and timer top-left, progress bar across the top centre, Leave top-right.
- Pad: 320 px square in the bottom-right corner (bottom-left in left-handed mode), slots in a row above it, emote button left of the slots.
- Track view fills the rest of the screen.

### Pad behaviour

- The pad captures pointer events with `touch-action: none` so drawing never scrolls or zooms the page.
- A stroke starts only on a pointer that went down inside the pad. A second finger is ignored while one stroke is open.
- Leaving the pad cancels the stroke with a short shake of the pad outline.
- After a valid stroke the pad clears with a 150 ms fade and the redraw burst plays on the wheel.
- During the 0.25 s swap cooldown the pad outline shows a filling ring; a stroke finished during the cooldown is applied when it ends.

### Spectating after the finish

A racer who finishes watches the rest of the race from a camera that follows the leader among those still racing. Tapping another racer’s dot on the progress bar follows that racer instead.

## Screens

Every screen below has four standard states unless noted: **loading** (skeleton of the final layout), **ready**, **empty** (copy from the catalog), and **error** (inline message with Retry). Only the extra states are listed per screen.

### Home

- **Layout:** top bar with avatar and level ring (opens Profile), coins, gems (tap opens Shop gems tab), inbox bell with unread count, settings gear. Centre: rider and vehicle on a slow turntable; tap opens Locker. Bottom: Race button (primary, 72 px tall) with the last mode on it and a small arrow to change mode. Left column: Missions card (3 progress bars), Pass card (tier and bar). Right column: Shop card (daily items preview, timer to refresh), Event card when an event runs, Social card (friends online count, clan goal bar).
- **States:** first session (only the Race button and turntable visible; cards appear as features unlock), rewards to claim (badge on the matching card), maintenance announced (banner under the top bar with a countdown).

### Mode picker

- **Layout:** 5 large tiles: Quick Race, Ranked, World Tour, Friends room, Weekly event. Each shows its rule in one line and the player’s status (league badge on Ranked, stars on World Tour, time left on the event).
- **States:** locked tile (greyed, lock icon, Unlocks at level N), event not running (tile hidden), Ranked banned (tile shows the ban end time).

### Queue and room fill

- **Layout:** track name and world art on top; 8 slots in two rows of 4, each slot showing rider, name, nameplate frame and league badge; bots show an AI tag; fill timer ring; pre-race chat panel collapsed to a single line with an expand handle; Leave queue button.
- **States:** searching (slots empty, spinner), filling (slots fill in as players join), locked (bots added, slots animate in), intro (3 s fly-over; the HUD fades in), countdown.

### Friends room

- **Layout:** room code in large type with Copy code and Share link buttons; 8 slots; host controls (track picker, bot fill on or off, bot tier, Lock room, Start); room chat panel; Leave room.
- **States:** host view, guest view, waiting for host (Start hidden, “Waiting for the host”), host changed (toast naming the new host), room locked (lock icon by the code), kicked (dialog, then Home), room closed (dialog, then Home).

### Race

See Race HUD. Extra states: reconnecting overlay (racer keeps moving under bot control, “Reconnecting... a bot is driving for you”), rejoined (toast “You’re back in control”), paused (World Tour only), leave dialog open.

### Results

- **Layout:** podium with the top 3 riders in their victory poses; full table of 8 places with names, times and AI tags; rewards panel that counts up XP, coins, pass XP and LP in sequence (skippable by tap); mission ticks; post-race chat panel; buttons: Race again (primary), Double coins (rewarded ad, when enabled), Home, Add friend on any real player’s row, Report on any row.
- **States:** you left (no rewards, “You left this race” banner), you were away (“A bot finished for you” banner and the bot’s placement), Ranked promotion or demotion (P1 pop-up queued), first win ever (confetti and a shareable card).

### World Tour

- **Map:** 12 world islands on one scrollable map, a path between them, stars per world and a lock with the unlock level.
- **World:** 5 track cards with best time, stars (3 star slots) and a Race button; world chest progress bar with claim.

### Locker

- **Layout:** live preview on the left (desktop) or top (phone) of the rider driving a test loop; 9 slot tabs; grid of items with rarity border; owned items first; set view toggle; Equip button; for unowned items, the source (shop, pass tier, chest, league) and a Go to button.
- **States:** new item badge, equipped tick, set complete glow.

### Shop

- **Tabs:** Daily (6 items, refresh timer), Featured (bundles and legendary sets), Gems (packs, starter pack, no-ads), Pass (Gold Pass purchase).
- **Purchase flow:** tap item, confirm dialog with price and preview, then for coins or gems the balance updates at once; for real money, the payment provider’s checkout opens and the client waits on the server’s grant message, showing “Finishing your purchase” with a spinner for up to 60 s, then the receipt dialog.
- **States:** not enough currency (button turns into Get more), purchase pending (blocks other buys), purchase failed (copy from catalog), sold out (featured limits), purchases blocked (guest: Link account dialog; parental limit reached: message with the reset date).

### Season pass

- **Layout:** horizontal scrolling track of 50 tiers, free row and Gold row, current tier centred; Claim all; Get Gold Pass; season time left; tier skip button.
- **States:** locked before day 3 (teaser), Gold owned, all claimed, bonus tiers.

### Leagues

- **Layout:** league badge and division, LP bar to next division, protection shield when active, season rewards by league, leaderboard tabs (Region top 100, Friends, Clan).
- **States:** not unlocked, placement (first 3 Ranked races show “Placement”), Ranked banned.

### Social

- **Friends tab:** search by name or friend code, your friend code with Copy, requests list, friends list sorted online first with presence, Invite to room, Message, Profile, Remove, Block.
- **DMs:** conversation list, unread counts.

### Clan

- **No clan:** clan search, recommended clans by level and country, Create clan (name, tag of 2 to 4 characters, description, emblem builder, join rule, minimum level).
- **In a clan:** clan banner and level, weekly goal bar, member list with roles and weekly points, clan chat, clan race night button (officers), settings (leader and officers).
- **States:** pending request, kicked (dialog), clan disbanded (inbox message).

### Profile

Banner, frame, rider, name, level, league, clan, stats (races, wins, podiums, best times per world, stars), badges. On other players’ profiles: Add friend, Message (friends only), Invite to room, Block, Report.

### Settings

| Section | Options |
|---|---|
| Audio | Master, music, effects, voice of emotes (0 to 100) |
| Graphics | Quality (Auto, Low, Medium, High), frame rate cap (30, 60), shadows, particles |
| Controls | Left-handed pad, pad size (S, M, L), haptics on supported phones |
| Language | English, Bahasa Indonesia |
| Notifications | Push on or off per kind, email opt-ins, quiet hours |
| Chat | Hide regional, hide global, who can DM me (friends, nobody), muted players list, blocked players list |
| Account | Linked sign-ins, link another, sign out, display name change, region (country), delete account |
| Privacy | Privacy choices, download my data, cookie and ad preferences, legal documents |

The Settings screen also has a **Help** section: Contact support (topic list, message up to 1,000 characters, an optional race picked from the last 10, Send), the support email support@inkwheel.yudi.page, and links to the privacy policy and terms. A sent ticket shows “We got your message” and its replies arrive in the inbox.

### Age check and parental consent

- **Age check:** full screen after the tutorial race; title “When were you born?”, month and year pickers with no default, Continue disabled until both are picked, one line on why it’s asked and that nobody else sees it. No Back button.
- **Parent email (under 18):** “Ask a parent to say yes” with one email field, a Send button, and “Race World Tour while you wait”. The address goes straight to Kids Web Services.
- **Waiting (limited mode):** Home shows only World Tour, Locker and Settings, with a banner “Waiting for a parent to say yes” and a Resend button (once a day). Social, Shop purchases with money, Ranked and Quick Race tiles show a lock with “A parent needs to approve this”.
- **Approved:** a P0 pop-up lists what the parent turned on; locked tiles open.
- **Declined or withdrawn:** a full-screen notice “A parent said no to online play” and the account is removed as the privacy spec sets out.
- **Birthday bands:** when a player moves up an age band, a P3 pop-up lists what changed.

## Chat, inbox and notifications UI

One chat panel component serves all seven channels, with only its header and history rules changing. The inbox is a screen, and in-game notifications are toasts and badges.

### Chat panel

- **Placement:** a bottom sheet on phones (collapsed: one line with the newest message; expanded: 60% of the screen height); a 360 px side panel on desktop. On the room fill and results screens it starts collapsed.
- **Message row:** nameplate frame and name (tap opens a mini profile), message text, time on long-press or hover. Bots never chat.
- **Composer:** text field (200 character limit with a counter from 180), quick-chat button that opens a grid of the 24 presets, Send. Enter sends on desktop; Shift plus Enter is ignored because messages are one line.
- **Long-press or right-click on a message:** Copy text, Mute player, Block player, Report message.
- **Rate limit:** after a send the Send button shows a 2 s ring; typing is still allowed.
- **Links:** URLs render as plain text, never as links.
- **States:** connecting (composer disabled, “Connecting to chat”), muted by a moderator (composer replaced by “You can chat again at HH:MM”), channel hidden in Settings (panel shows a one-line note with Show), empty (“Say hi”), DMs restricted by the other player (“This player only accepts messages from friends”), quick-chat only (players under 16 outside friend DMs: the text field is replaced by the quick-chat grid and the line “Use quick-chat here”), chat off by a parent (composer hidden, “A parent has turned chat off”).

### Channel switcher

The social screen has a channel switcher with Friends (DM list), Clan, Regional (shows the country flag) and Global. Unread counts appear on each. Pre-race, post-race and Friends room chats appear only inside their own screens.

### Inbox

- **List:** newest first, grouped by Today, This week, Older. Each row: icon by type, title, one-line preview, age, unread dot, Claim button for rewards, expiry for items with one.
- **Detail:** title, full text, attached rewards with a Claim button, action buttons for social messages (Accept, Decline).
- **Bulk:** Claim all and Mark all read.
- **States:** empty (“Nothing here yet”), claimed (button becomes a tick), expired (greyed, “Expired”).

### Toasts and badges

- **Toasts:** top centre, 3 s, at most one at a time with a queue of 3; tap opens the related screen. Used for friend online (only for favourites), room invite (with Join), reward added, chat mention in clan.
- **Badges:** red dot with a count on the inbox bell, Social, Pass, Missions and Shop (new daily items). Counts come from one `badges` object pushed by the server on change.

### Push opt-in UI

- The trigger fires (first friend, first clan, or 5th race).
- A P3 pop-up explains: “Get a ping when friends invite you to a race. Two a day at most.” Buttons: Turn on, Not now.
- Turn on calls the browser permission prompt. On iPhone or iPad outside Home Screen mode, it instead shows a 3-step guide to Add to Home Screen.
- If the browser blocks the prompt, Settings shows how to allow notifications for the site.
- Not now: the prompt is not shown again for 14 days.

## Modals and dialogs

Every dialog has a title, one or two lines of body text, and at most two buttons, the safe choice on the left. Dialogs that destroy something or cost league points use the danger style on the confirm button.

| Dialog | Opened by | Body | Buttons |
|---|---|---|---|
| Leave race (casual modes) | Leave button, Back, Esc | A bot finishes the race for you, and you won’t get rewards for it | Keep racing, Leave |
| Leave race (Ranked) | Same | Leaving costs N LP (exact number shown) | Keep racing, Leave and lose N LP |
| Leave queue | Leave queue | None | Stay, Leave |
| Purchase confirm | Buy on any item | Item preview, price, balance after | Cancel, Buy |
| Real-money purchase | Buy on gem pack or pass | Price in local currency; you’ll finish payment on the next screen | Cancel, Continue |
| Purchase receipt | Grant message | Items received, order id | OK |
| Link account | Buy as guest, after race 5, Settings | Keep your progress on any device | Not now, Google, Apple, Discord |
| Signed in elsewhere | Server ends this session | Your account was opened on another device | OK (returns to the boot screen) |
| Report | Report on any name, message, profile, clan or room | Reason list, optional note up to 300 characters, the reported message shown | Cancel, Send report |
| Block player | Block action | They can’t message you or join your rooms | Cancel, Block |
| Remove friend | Remove | None | Cancel, Remove |
| Kick from room | Host kick | They can’t rejoin this room for 10 minutes | Cancel, Remove |
| Sanction notice | Server, P0 | Sanction, reason, end time | Appeal, OK |
| Appeal | Appeal button | Text up to 500 characters | Cancel, Send |
| Change name | Settings | New name field with live checks (length, characters, banned words, taken) and the price | Cancel, Change |
| Delete account | Settings, Account | What is deleted and what is kept, the 30-day window, a Delete now option that skips the window, type DELETE to confirm | Cancel, Delete my account |
| Account deletion pending | Sign-in during the 30 days | Deletion scheduled for DATE | Keep deleting, Cancel deletion |
| Update required | Server says the client is too old | A new version is ready | Reload |
| Maintenance | P0 or boot | Expected end time, link to announcement | OK |
| Age check | After the tutorial race (see Age check and parental consent) | Birth month and year picker | Continue |
| Rewarded ad offer | Double coins and other placements | What the ad gives | No thanks, Watch ad |

Dialogs trap focus, close on Esc only when they are not destructive, and restore focus to the control that opened them.

The privacy prompt with its consent choices, and the age check and parental consent screens, follow the [Privacy and compliance spec](https://claude.ai/artifact/1BsgznzV28FbjPT2zVksQJ).

## Design tokens and components

All colours, sizes and motion come from tokens in `ui/tokens.css`, so a season theme can restyle menus by swapping one file. The game has one light, bright theme; it does not follow the system dark mode, because the 3D worlds are bright.

### Tokens

| Token | Value | Use |
|---|---|---|
| `--c-ink` | #1E1B2E | Main text |
| `--c-ink-2` | #5B5670 | Secondary text |
| `--c-paper` | #FFFDF7 | Panels |
| `--c-paper-2` | #F2EEE3 | Panel insets, rows |
| `--c-accent` | #FF5A36 | Primary buttons, Race button |
| `--c-accent-2` | #2F6BFF | Links in menus, selection |
| `--c-good` | #22A05B | Gains, ticks |
| `--c-warn` | #F2A900 | Timers, warnings |
| `--c-bad` | #D93A3A | Losses, danger buttons |
| `--c-common` to `--c-legendary` | #9AA0A6, #3B82F6, #A855F7, #F59E0B, season colour | Rarity borders |
| `--radius-s`, `--radius-m`, `--radius-l` | 8 px, 14 px, 24 px | Chips, cards, sheets |
| `--space-1` to `--space-6` | 4, 8, 12, 16, 24, 32 px | Spacing scale |
| `--font-body` | Nunito (SIL Open Font License), 16 px | Body text |
| `--font-display` | Fredoka (SIL Open Font License), 24 to 48 px | Titles, numbers |
| `--touch-min` | 48 px | Minimum touch target |
| `--motion-fast`, `--motion-base` | 120 ms, 220 ms, ease-out | Transitions |

All text and background pairs meet WCAG 2.2 AA contrast (4.5:1 for body text, 3:1 for large text); the token file’s test checks every pair in CI.

### Components

| Component | Variants | Notes |
|---|---|---|
| Button | primary, secondary, ghost, danger; sizes S, M, L, XL | Loading state with a spinner; disabled state with a reason tooltip |
| CurrencyPill | coins, gems, event tickets | Animated count on change |
| ItemCard | by rarity; owned, equipped, locked, new | Used in Locker, Shop, Pass, rewards |
| ProgressBar | linear, ring | Missions, pass, LP, fill timer |
| Tabs | top, segmented |  |
| Sheet | bottom sheet (phone), side panel (desktop) | Chat, filters |
| Dialog | info, confirm, danger | Focus trap |
| Toast | info, success, social |  |
| Avatar | rider head, frame, level ring |  |
| NamePlate | frame, league badge, AI tag, clan tag | Lobby, race, results |
| Skeleton | line, card, grid | Loading states |
| EmptyState | icon, title, body, action |  |
| ErrorInline | message, Retry |  |
| Countdown | short (s), long (d h m) | Season, events, shop refresh |
| CodeField | 6 characters with paste support | Room codes |

The fonts are free for commercial use under the SIL Open Font License and are self-hosted with the build.

## Input, accessibility and localization

The game plays with touch, mouse or keyboard plus mouse, and every menu works with a keyboard alone.

### Input map

| Action | Touch | Mouse and keyboard |
|---|---|---|
| Draw | One finger in the pad | Left button in the pad |
| Saved wheel 1 to 3 | Tap slot | 1, 2, 3 |
| Save to slot | Long-press slot 0.5 s | Shift plus 1, 2, 3 |
| Emote | Emote button | E, then 1 to 4 |
| Leave or pause | Top-right button | Esc |
| Back in menus | Back arrow, Android back gesture | Esc, browser Back |
| Menu focus | Tap | Tab, Shift plus Tab, arrows in grids, Enter, Space |
| Open chat | Chat handle | T |

### Accessibility

- **Keyboard:** every menu control is reachable with Tab in reading order, with a visible 3 px focus ring.
- **Screen readers:** menus use real buttons, headings and lists with labels; the race itself is visual and is not described live, but the results are announced.
- **Colour:** obstacle colours are paired with an icon shape, so they read for colour-blind players. A colour-blind mode adjusts the obstacle palette for protanopia, deuteranopia and tritanopia.
- **Motion:** a Reduce motion setting (on by default when the browser reports `prefers-reduced-motion`) turns off camera shake, confetti and menu slides.
- **Text size:** menus scale with the browser’s text size up to 200% without clipping.
- **Pad size****:** A larger pad size (L) gives players with less precise movement more room. Strokes are never reshaped, because the drawn shape is the only performance variable.
- **Timing:** no menu has a timer the player must beat, except the fill and countdown phases of a race.

### Localization

- Launch languages: English and Bahasa Indonesia. The language comes from the browser on first launch and can be changed in Settings.
- All strings, including the copy catalog, item names and quick-chat presets, live in `i18n/en.json` and `i18n/id.json`. Keys missing from a language fall back to English and are logged.
- Numbers, currencies and dates use `Intl.NumberFormat` and `Intl.DateTimeFormat` with the player’s locale; prices use the currency the payment provider returns.
- Layouts allow 40% text growth, because Indonesian strings often run longer than English.
- No text is baked into images or 3D textures.

## Client performance and asset loading

The first race must start within 5 seconds on a 4G phone, so the client loads in three waves and never blocks on content the player does not need yet.

### Budgets

| Item | Budget |
|---|---|
| Initial JavaScript (boot, shell, race, HUD) | 350 KB compressed |
| First track (Meadow Run 1) with its models and textures | 1.5 MB compressed |
| Time to first race on 4G (about 10 Mbps) | Under 5 s |
| Frame rate | 60 fps mid-range 2022 phone; 30 fps floor on low-end with the Low preset |
| Draw calls in a race | Under 150 |
| Triangles on screen | Under 150,000 |
| Memory | Under 400 MB on phones |
| Menu screen chunk | Under 60 KB compressed each |

### Loading waves

- **Boot:** shell, session check, config, tutorial track. The tutorial starts as soon as this wave lands.
- **During the first race:** Home, Results, Locker and the starter cosmetics.
- **On demand:** each world’s assets when the player unlocks it or a room picks one of its tracks (preloaded during room fill), and each screen’s code when it opens.

### Asset pipeline

- Models: glTF binary (`.glb`) with Draco mesh compression; textures in KTX2 with Basis Universal so phones get GPU-compressed textures.
- One texture atlas per world; cosmetics share a palette atlas so recolours cost no extra textures.
- Every asset file name carries a content hash; the CDN caches them for one year. The `manifest.json` that maps names to files is cached for 60 seconds.
- A service worker caches the shell and the last 3 worlds used, so returning players start almost instantly and the game installs as a Home Screen app.

### Quality presets

| Preset | Resolution scale | Shadows | Particles | Max fps |
|---|---|---|---|---|
| Low | 0.6 | Off | 25% | 30 |
| Medium | 0.8 | Blob shadows | 60% | 60 |
| High | 1.0 | Real-time for racers | 100% | 60 |

Auto picks a preset from a 3-second benchmark during the first load and steps down one preset if the frame rate stays under target for 10 seconds in a race.

## Error and empty-state copy

Every error the server can return maps to one line of copy that says what happened and what the player can do. Messages never show codes to the player; the code goes to the logs and the support view.

| Code | Where | Copy (English) |
|---|---|---|
| `NETWORK_OFFLINE` | Anywhere | You’re offline. We’ll reconnect as soon as you’re back. |
| `NETWORK_TIMEOUT` | Any request | That took too long. Try again. |
| `SESSION_EXPIRED` | Any request | Please sign in again to keep playing. |
| `SESSION_REPLACED` | Any | Your account was opened on another device. |
| `MAINTENANCE` | Boot, queue | Inkwheel is getting an update. Back at HH:MM. |
| `CLIENT_OUTDATED` | Boot, any | A new version is ready. Reload to play. |
| `BANNED` | Boot | Your account is suspended until DATE. Reason: REASON. |
| `RANKED_BANNED` | Ranked tile | Ranked is locked for you until DATE. |
| `CHAT_MUTED` | Chat composer | You can chat again at HH:MM. |
| `CHAT_RATE_LIMIT` | Chat composer | Slow down a little. |
| `DM_NOT_ALLOWED` | DM composer | This player only accepts messages from friends. |
| `ROOM_NOT_FOUND` | Room code join | We couldn’t find a room with that code. |
| `ROOM_FULL` | Room code join | That room is full. |
| `ROOM_LOCKED` | Room code join | The host has locked that room. |
| `ROOM_KICKED` | Room code join | You can’t rejoin that room for a few minutes. |
| `QUEUE_FAILED` | Queue | We couldn’t start a race. Try again. |
| `RACE_ENDED` | Rejoin | That race has finished. Here are the results. |
| `NAME_TAKEN` | Name change | That name is taken. |
| `NAME_INVALID` | Name change, clan create | Names can use 3 to 16 letters, numbers and underscores. |
| `NAME_BANNED_WORD` | Name change, clan create | That name isn’t allowed. Try another. |
| `NOT_ENOUGH_COINS` | Shop | You need more coins. |
| `NOT_ENOUGH_GEMS` | Shop | You need more gems. |
| `PURCHASE_FAILED` | Checkout | The payment didn’t go through. You haven’t been charged. |
| `PURCHASE_PENDING` | Checkout | Your payment is still processing. Your items will arrive in your inbox. |
| `PURCHASE_LIMIT` | Checkout | You’ve reached this month’s spending limit. It resets on DATE. |
| `PURCHASE_NEEDS_ACCOUNT` | Checkout | Link an account first so your purchases are never lost. |
| `PARENT_CONSENT_NEEDED` | Chat, purchase | A parent needs to approve this first. We’ve sent them an email. |
| `AD_NOT_AVAILABLE` | Rewarded ad | No video is available right now. Try again later. |
| `REWARD_EXPIRED` | Inbox | This reward has expired. |
| `UNKNOWN` | Anywhere | Something went wrong. Try again. |

| Code | Where | Copy (English) |
|---|---|---|
| `REGION_BLOCKED` | Boot | Inkwheel isn’t available in your country yet. |
| `CONSENT_PENDING` | Locked tiles, purchases, chat | A parent needs to approve this. We’ve sent them an email. |
| `CONSENT_DECLINED` | Boot | A parent said no to online play. |
| `CHAT_QUICK_ONLY` | Chat composer | Use quick-chat here. |
| `CHAT_PARENT_OFF` | Chat composer | A parent has turned chat off. |
| `PURCHASE_PARENT_OFF` | Checkout | A parent hasn’t turned on purchases. |
| `TICKET_SENT` | Contact support | We got your message. Replies arrive in your inbox. |

### Empty states

| Screen | Copy | Action |
|---|---|---|
| Friends | Race with friends: share your friend code. | Copy code |
| DMs | No messages yet. | Open friends |
| Inbox | Nothing here yet. | None |
| Clan search | No clans match. Make your own? | Create clan |
| Leaderboard (friends) | Add friends to compare times. | Open friends |
| Locker slot | Earn items from races, the pass and the shop. | Open shop |

The Indonesian version of every line lives beside it in `id.json` and is reviewed by a native speaker before launch.
