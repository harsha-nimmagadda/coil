# Coil

Multiplayer snake in the browser. Up to 4 snakes in one arena: friends online (peer-to-peer, no server),
bots, or two players on one keyboard. Eat to grow, starve and you shrink, hit anything and you die.
Tunnels in the walls, power-ups (speed, ghost, magnet, shrink), and an arena that closes in during the second half.
Fixed respawns and a time limit: longest snake at time-up wins, or the last one alive.

Live: https://harsha-nimmagadda.github.io/coil/

Built with Vite + TypeScript, Canvas 2D, Web Audio and PeerJS. See `PLAN.md` for rules and architecture.

## Run locally

```bash
npm install
npm run dev      # dev server (also on your LAN, for phones)
npm test         # unit tests (Vitest): engine, bots, net, client
npm run build    # type-check + static build into dist/
```

## Controls

- Arrows or WASD (local 2-player: P1 = WASD, P2 = arrows)
- Phones: swipe on the board, or the on-screen d-pad
- Space / Esc pauses (offline), Enter opens chat (online)

Deploys to GitHub Pages from `main` via `.github/workflows/deploy.yml`.
