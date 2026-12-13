# Dart the Monsters

A 2D mobile browser game (Vite + TypeScript + Canvas). Monsters walk down from the
misty top of the screen toward you; swipe to throw darts at them.

## Gameplay

- **Swipe** anywhere to throw. Direction comes from the swipe; dart speed (and so
  range) comes from how fast you flick. Darts fly straight and slow down from drag
  until they drop.
- Monsters that reach the danger zone at the bottom **chew your health** (100% → 0%).
  At 0% you lose a life (3 lives); a shockwave clears the attackers.
- **Heal** (left button / `H`) charges over 25s and restores 40%.
- **Multi-dart** (right button / `M`) charges over 18s; arm it, and your next swipe
  throws a fan of 9 darts.
- Waves grow in size and speed. Each monster's speed is random between a min and max
  that rise with the wave number. From wave 2 there are fast monsters; from wave 4,
  armored tanks with 3 HP.
- Your high score is saved in `localStorage`.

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

## Layout

```
src/game/      Game loop, simulation, rendering, input, audio, waves
src/net/       Signaling client, WebRTC peer, cross-screen edge mapping + messages
server/        Transport-agnostic signaling handler (shared by function + dev server)
netlify/       Netlify Function
tests/         Vitest unit tests
```
