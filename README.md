# Dart the Monsters

A 2D mobile browser game (Vite + TypeScript + Canvas). Monsters walk down from the
misty top of the screen toward you; swipe to throw darts at them.

## Gameplay

- **Swipe** anywhere to throw. Direction comes from the swipe; dart speed (and so
  range) comes from how fast you flick. Darts fly straight and slow down from drag
  until they drop.
- **Mouse and keyboard:** point to aim (the arm follows the pointer), hold `Space`
  to charge and release to throw. A tap lands about halfway up the screen and a
  full charge (1 second) just past the top; a solid line shows where the dart will
  stop. `P` or `Esc` pauses. The menu shows these controls only on devices with a mouse.
- Monsters that reach the danger zone at the bottom **chew your health** (100% → 0%).
  At 0% you lose a life (3 lives); a shockwave clears the attackers. Losing the
  last one turns the field red with "The monsters killed you!" for 3 seconds
  (`DEATH_DELAY`) before the game-over menu slides in.
- **Heal** (left button / `H`) charges over 25s and restores 40%.
- **Multi-dart** (right button / `M`) shows up when a game reaches **wave 7**
  (from the start once you own Bigger fan). It charges over 18s; arm it, and
  your next throw is a fan of 5 darts (10 / 15 / 20 with Bigger fan).
- Waves grow in size and speed. Each monster's speed is random between a min and max
  that rise with the wave number. From wave 2 there are fast monsters; from wave 4,
  armored tanks with 3 HP; from wave 10, **jumping monsters** that hop forward and
  to the side: in the air a dart has to hit the monster itself, not its shadow.
- **Unlocks** are saved on the device (the highest wave you've cleared, in
  `localStorage`): the **Ranger** skin is locked until you clear wave 5.
  Abilities never get stronger by themselves: you choose what to improve in the
  shop, with dart coins.
- **Between waves** the results come up one line at a time, 2 seconds apart:
  monsters defeated, points, clear bonus, the dart coins (counting up with a coin
  sound) and anything unlocked. Tap (or press Enter) to bring the next line up
  sooner. Once everything is shown, **Continue** starts the next wave's
  countdown: solo waits for it, so you can rest as long as you like; 2-player
  moves on by itself after a short rest so nobody waits on the other. Timings
  are in `src/game/constants.ts`.
- **Pause**: the ⏸ button at the top (or `P` / `Esc`), solo only.
- **Your stats** (menu): highest wave reached, best score, most kills in a
  game, monsters killed, darts thrown, accuracy (darts that hit a monster),
  best hit streak (darts in a row that hit), games played and dart coins
  earned, plus how many of today's paid games are used. Kept on the device; a game adds to
  them at every cleared wave and when it ends (`src/game/stats.ts`).
- **Dart coins**: clearing a wave pays coins for the points you scored in it,
  saved across games. The rate per point climbs to its peak at wave 10 (0.3 ×
  the wave number, so 3 coins a point at wave 10), then drops 20% each wave
  after, since upgrades make long runs easier; a wave past 10 always pays at
  least 1,000. In one good run that's about 27K by wave 10, 91K by wave 20 and
  112K by wave 30, then little more.
  - **Daily limit**: only your first **3 games** each day (local time) pay
    dart coins. A game takes one of those slots when it clears its first wave
    (losing in wave 1 doesn't use one up), then pays for every wave it clears;
    later games that day pay nothing (their wave-1 banner and results say so).
    Three runs past wave 30 earn about 340K a day: a third of the ~1.07M the
    whole shop costs. The menu, shop and game-over screen show how many paid
    games are left once one is used. Values are in `src/game/upgrades.ts`
    (`REWARD`) and `src/game/daily.ts` (`PAID_GAMES`).
  - Spend them in the **Shop** (menu, or straight from the game-over screen) on
    permanent upgrades, three tiers each. Tiers cost **24,000 / 38,400 /
    90,000**: one good run affords tier 1 after 10 waves, tier 2 after 12 and
    tier 3 after 20. Exploding darts cost 3.75 times as much
    (**90,000 / 144,000 / 337,500**): tier 1 takes a game through wave 20.

  | Upgrade | Per tier |
  |---|---|
  | Life regen | heal recharges 10% faster |
  | Bigger fan | the multi-dart fan throws 10 / 15 / 20 darts (instead of 5), and multi-dart is available from wave 1 |
  | Piercing darts | after a kill, fly on through 1 / 2 / 3 more monsters |
  | Slow time | new ability (`T`, recharges in 30s): monsters move 25 / 50 / 75% slower for 5s |
  | Exploding darts | hits kill everything close by and deal 1 damage in a wider ring; the blast grows with each tier (tier 1 is small, tier 3 the largest) |

  Badges under the health bar show what's active, each with its own icon and
  color; piercing darts fly with a cyan trail, exploding ones orange. Every value
  lives in `src/game/upgrades.ts`.
- Your high score is saved in `localStorage`.

## Sending dart coins

**Send coins** on the menu gives dart coins to another player.

1. Enter an amount: at most the coins you have, minus any already locked in
   earlier sends. Optionally, name who it's for (same rules as player names): the
   link's page then says "Alex sent 2,000 dart coins to Sam", and your list of
   sends shows it too.
2. Confirm. The confirmation says that once the other player accepts the coins,
   they can't be retrieved.
3. You get a link to share: `/?gift=<your player id>.<transfer id>#<secret>`.
   The secret is in the URL fragment, which browsers never send to the server.
   The game clears it from the address bar as soon as the link opens.
4. The other player opens the link and taps **Accept** (the coins are added to
   theirs) or **Decline**.

While a transfer is pending its coins are **locked**: they still count in your
total but can't be spent in the shop or sent again. An accepted transfer takes
them for good. A declined one, one you take back (**Take back** on the Send
coins screen), or one nobody accepts within **48 hours** reverts, and the coins
unlock. The game checks your pending transfers when it starts, when it comes
back online, and when you open the shop or Send coins. Until it can reach the
server, the coins stay locked.

- `netlify/functions/transfers.mts` (`POST /api/transfers`) keeps each transfer
  in the `coin-transfers` Netlify Blob store under its sender
  (`<player id>/<transfer id>`). It stores only SHA-256 hashes of the link's
  secret and of the sender's own key (needed to take a transfer back). Writes
  are conditional on the blob's ETag, so an accept and a take-back at the same
  moment can't both win. Netlify's limiter allows 30 requests per minute per IP.
- The logic is in `server/transfers-core.ts`, the client in
  `src/net/transfers.ts`, and the locked coins in `src/game/outbox.ts`.
- The function checks every request itself and trusts nothing from the browser:
  - only a JSON object with a known action, under 2 KB;
  - ids, keys, secrets and hashes in their exact formats;
  - both names (sender and receiver) by the player-name rules, so neither can
    carry a link;
  - stored blobs are re-checked when read, and a malformed one counts as missing.
- A player id is bound to the first sender key that sends from it (a
  `<player id>/owner` blob holding the key's hash). Nobody else can create
  transfers under that id, even though it's visible in the links.
- Coins live on each device, so the server can't know a sender's real balance.
  To limit what a faked balance could hand out, one transfer carries at most
  **1,500,000** coins (a little more than the whole shop costs), and a player id
  can send at most **20** times in 48 hours (`shared/transfers.ts`). Each
  transfer can still be accepted only once.

## Hall of fame (solo)

Before a solo game you choose a name. It starts as a random animal name like
"Fruity Tiger" or "Brave Worm"; the word lists are in `shared/names.ts`. Your name is
saved in `localStorage` for next time. At game over the score goes to the top-100
hall of fame.

- `shared/player-name.ts` holds the name rules: 2–20 characters; letters from any
  script, digits, spaces and `- ' . _`; no links. The browser uses them for instant
  feedback, and the function enforces them.
- `shared/hall-of-fame.ts` checks each score: integers only, and no more than the
  game could possibly award by that wave (a sum assuming every monster was a tank).
  It also keeps one row per name (case-insensitive) with that player's best score.
  Only the top 100 are kept, so lower scores rotate out as better ones arrive.
- `netlify/functions/scores.mts` (`GET`/`POST /api/scores`) stores the board as one
  Netlify Blob. Writes are conditional on the blob's ETag and retried, so scores
  submitted at the same moment aren't lost. Netlify's built-in limiter allows
  20 requests per minute per IP, so no IP addresses are stored.
- If a score can't be sent (for example, offline in the installed app), it's kept and
  sent the next time the game is online.
- These checks stop malformed and impossible scores, but not a determined cheater
  sending plausible numbers. That would need the game to run on the server.

`npm run dev` and `npm run preview` serve the APIs from memory, so the local board
and coin transfers reset when the server restarts.

## Multiplayer (2 phones, WebRTC)

1. Player 1 taps **Host 2-player** and picks a layout:
   - **Side by side**: phone 2 extends phone 1's width (on the left or right).
   - **Top to top**: phones lie top edge to top edge with the players facing each other.
     Each player's monsters come from their own screen top, and darts leaving the top
     edge come out of the other phone's top edge (mirrored).
2. Player 2 scans the QR code, opens the link, or pastes the room code under **Join**.
3. The host taps **Start**.

Darts cross from one screen to the other. Each phone runs its own monsters. The host
starts each new wave once both players have cleared the current one. Kills made with
your darts on your partner's screen count toward your score.

**Signaling:** the host creates a GUID room and writes its full SDP offer
(non-trickle ICE) to `PUT /api/signal?room=<guid>&kind=offer`. The guest reads it and
writes an answer, and the host polls for that answer. After the connection opens, the
host deletes the room. The endpoint is a Netlify Function (`netlify/functions/signal.mts`)
backed by **Netlify Blobs** with strong consistency. Signals are write-once and expire
after 15 minutes. The shared logic lives in `server/signal-core.ts`.

## Development

```bash
npm install
npm run dev          # Vite on your LAN (--host); /api/signal is served from memory
npm run netlify:dev  # same, but with the real Netlify Function + Blobs
npm test             # unit tests (edge mapping, waves, signaling)
npm run build
```

To test multiplayer on two phones locally, run `npm run dev` and open the
`Network:` URL on both phones (same Wi-Fi). Two browser tabs also work.

## Deploy

```bash
npm run deploy:preview  # draft deploy with a unique preview URL
npm run deploy          # production deploy
```

Both use the Netlify CLI (`npm i -g netlify-cli`). The first run asks you to log in
and to link or create a site. To do that up front, run `netlify login` and then
`netlify link` or `netlify init`. Netlify Blobs needs no configuration when it runs
on Netlify.

## Installing (PWA)

The game can be installed and runs offline.

- `public/manifest.webmanifest` describes the installed app: fullscreen, portrait,
  with regular and maskable icons.
- The build generates `dist/sw.js` from `pwa/sw.js` and lists every built file in it
  for precaching. Its cache name is a hash of those files and of the template, so
  each deploy gets a fresh cache and old ones are deleted.
- Page loads are network-first, so a new deploy shows up right away, with the cached
  copy used when offline. Assets are served from the cache first. `/api/*`
  (signaling) is never cached.
- The menu shows an **Install app** button in browsers that support install prompts
  (Chrome, Edge, Samsung Internet). On iPhone and iPad it shows how to use
  Share → Add to Home Screen instead.
- The worker is registered only in production builds. To try it locally, run
  `npm run build && npm run preview`.

Icons are drawn by `scripts/icon.html`. Regenerate them with `npm run icons` (needs
Google Chrome and ImageMagick).

## Player skins

A skin is a set of images, not drawing code. Each one has a body seen from behind and
a separate throwing arm that rotates around the shoulder. The game animates them
itself: the arm follows your aim, pulls back while you drag, and snaps forward on a
throw. The player also leans into throws, breathes while idle, shakes when hurt, and
holds a dart that reappears after each throw.

To add a skin, use the Skin Lab below: it writes everything for you. By hand, put
`body` and `arm` images (SVG, PNG or WebP with transparency; the arm pointing right,
the shoulder joint near its left end) and a `skin.json` in `src/assets/skins/<id>/`,
copying an existing skin's `skin.json` as a template. Points are in image pixels and
`scale` is world units per image pixel (the screen is 1000 units tall).

### Skin Lab

Every folder in `src/assets/skins/` with a `skin.json` is a skin: the game finds them
by itself, sorted by the `order` field (the lowest is the default skin). A folder
holds `body.<svg|png|webp>`, `arm.<svg|png|webp>` and `skin.json` with the points,
scale, resting angle and layers (`z`, higher draws on top).

To make or edit skins, run the dev server and open `/skin-lab.html` (there's a
🛠 Skin Lab link on the menu in dev). It's dev-only and not part of the build.

1. Drop in a **sprite sheet** (one generated image with the body and the arm side by
   side), or the two pieces separately, or pick an existing skin to edit it. For a
   sheet, the lab removes a solid background, finds the body and the arm, and lets you
   fix the boxes before cutting them out. Keep the arm apart from the body in the
   image: a touching arm can be boxed by hand, but the body keeps a notch.
2. Click or drag to place the body's anchor and right shoulder, and the arm's joint
   and hand.
3. Adjust the scale, the resting arm angle and the layers while the preview animates
   with the game's own drawing code. Drag in the preview to aim and throw.
4. Give it an id and a name and press **Save to game**. The lab shrinks bitmaps to
   what a phone needs, writes the folder (asking before replacing an existing skin),
   and keeps the sheet in `art/skins/<id>/` as WebP at quality 90 (about 11× smaller
   than PNG, no visible change). Open game tabs reload with the
   new skin in the picker. Commit and deploy to ship it.

Saving goes through a dev-server-only endpoint (`/__skin-lab/skins`) that accepts
requests from this computer only, even though the dev server is reachable on the LAN.

The skin picker on the menu lists every skin, and the choice is saved in
`localStorage`. Images are rasterized once at their on-screen size, so SVGs stay
crisp and cost nothing per frame.

## Share image and meta tags

`index.html` has Open Graph and Twitter card tags. Share crawlers need absolute URLs,
so the build replaces `%SITE_URL%` with Netlify's `URL` in production, or with
`DEPLOY_PRIME_URL` in other contexts. Set `SITE_URL` to override either one. The image
is `public/og-image.jpg` (1200×630, JPEG quality 88). It's drawn by `scripts/og-image.html`; after
editing that file, regenerate the image with `npm run og:image` (needs Google Chrome).

## Layout

```
src/game/      Game loop, simulation, rendering, input, audio, waves
src/net/       Signaling client, WebRTC peer, cross-screen edge mapping + messages
server/        Transport-agnostic signaling handler (shared by function + dev server)
netlify/       Netlify Function
tests/         Vitest unit tests
```
