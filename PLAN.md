# Coil — P2P multiplayer snake (working title)

Browser game, Vite + TypeScript, Canvas 2D, no framework. PeerJS for peer-to-peer online play.
Phase 1 (now): gameplay with simple code-drawn art. Phase 2 (after playtesting): art style.

Code reused from the author's earlier games:
- [TriLine](https://github.com/harsha-nimmagadda/TriLine) — PeerJS networking (`src/net/*`: peer, roomCode, transport, protocol, session, voice), chat UI (`src/ui/chat.ts`), screens/dialogs, sound, storage.
- [shatter](https://github.com/harsha-nimmagadda/shatter) — Canvas render loop, input (`src/input/*` keyboard/pointer/swipe), Web Audio synth (`src/audio/*`), PWA/service worker (`tools/swPlugin.ts`), HUD, menus.

## Game rules

- Grid arena (default 40 x 40 cells), classic tile-based snakes, up to 4 snakes (any mix of online players, bots, local players).
- Each snake moves one cell per move-step. Turning: queue of up to 2 buffered turns per snake; 180° reversals ignored.
- **Eat** food → grow. Big food (rarer) grows more.
- **Hunger**: if a snake goes too long without eating, its tail shrinks by one cell every N ticks. At length below the minimum (2) it dies (starved).
- **Death**: head enters a wall, any snake body (including own), or head-on with another head (both die).
  Dead snake's body turns into food pellets (some fraction of its cells).
- **Respawns**: each player has a fixed number of lives (default 3 respawns). After death, respawn after ~2 s at a safe spot with starting length, brief invulnerability (~1.5 s, drawn blinking).
  With no respawns left, the player is out.
- **Tunnels (pipes)**: the outer wall is solid except a few paired gaps (e.g. 2 pairs: left↔right and top↔bottom, positioned in the middle third). Entering a gap exits from its paired gap on the opposite side, like Pac-Man. No general wrap-around.
- **Power-ups** (spawn occasionally, last ~5–8 s):
  - `speed` — moves twice per tick.
  - `ghost` — pass through snake bodies (not walls).
  - `magnet` — pulls nearby food toward you.
  - `shrink` — instantly cuts every *other* living snake by ~30% (min length kept).
- **Shrinking arena**: after ~50% of the time limit, the playable area shrinks by one ring every few seconds down to a minimum size. Wall rings are lethal. Tunnels close when their ring closes. Food/power-ups inside the closed ring are removed.
- **Match end**: time limit (default 3 min). At time-up, longest living snake wins (ties: more kills, then earlier-joined). If all but one player are permanently out before time-up, the last one alive wins immediately. If everyone is out, longest peak length wins.
- Countdown 3-2-1 before start.

Tick: 10 ticks/s base (configurable). Engine is a pure, deterministic function of (state, inputs) with a seeded RNG in the state.

## Architecture

```
src/engine/   pure rules, no DOM. types.ts = contract.          [engine agent]
src/ai/       bot decisions (pure, uses engine).                [engine agent]
src/net/      PeerJS star topology: host relays to ≤3 guests; voice mesh. [net agent]
src/game/     match controller: host loop (step + broadcast), guest view, local loop. [client agent]
src/render/   canvas renderer, code-drawn art (phase 1).        [client agent]
src/input/    keyboard (WASD + arrows for 2 local players), swipe + on-screen d-pad. [client agent]
src/audio/    Web Audio synth SFX.                              [client agent]
src/ui/       screens: home, lobby (room code, players, bots), HUD, chat, results. [client agent]
tests/        Vitest.
```

Online model: **host-authoritative**. Guests send turn inputs; the host runs `step()` at the tick rate and broadcasts a compact snapshot every tick. Guests render the latest snapshot, interpolating between the last two. Bots run on the host.

## Performance rules (keep these when adding art)

Budget: a mid-range phone must hold 60 fps. Current cost is ~0.4 ms of render() per frame on desktop; check with `?debug`.

- **Static layer**: floor, walls and closed rings are baked into one offscreen canvas (`Renderer.drawStatic`) and rebuilt
  only when size, inset or theme changes. Put any detailed background art (tiles, textures, wall sprites) there.
- **Sprites**: pre-render each sprite (snake segments, heads per direction, pickups, power-up badges) once per cell size
  into an offscreen canvas/atlas, then `drawImage` per frame. Never draw complex paths, gradients or text per object per frame.
- **No per-frame `shadowBlur`, `filter` or large gradients**: bake glows into sprites.
- **Pixels**: DPR is capped at 2 (`Renderer.maxDpr`). Lower it before adding effects if phones struggle.
- **No layout reads in the frame**: canvas size comes from a ResizeObserver; HUD writes only when values change.
- **No per-frame allocation in hot loops** (particles compact in place; cache text widths).
- **Network**: snapshots go on an unordered channel; guests play back through a jitter buffer (`GuestFeed`),
  ~1 tick + measured jitter behind the host. Keep snapshots well under 15 KB (they are 2–5 KB now).
