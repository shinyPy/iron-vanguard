# Iron Vanguard

|                                                                                                                                                                                                                                              |                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [![1](assets/1.png)](assets/1.png)                              | [![2](assets/2.png)](assets/2.png)                                     |
| [![3](assets/3.png)](assets/3.png)                                    | [![4](assets/4.png)](assets/4.png)                                  |

Iron Vanguard is a top-down tactical mech shooter for 1 to 4 players, built to run in the browser.

Every mission drops a 4-mech squad into an industrial arena to destroy three relay towers and hold an extraction pad for 30 seconds. You can play solo with three AI wingmen, or host a co-op room with a 6-character code. Empty seats fill automatically with AI, and if someone disconnects mid-match, an AI pilot takes over their mech on the next tick until they reconnect.

All visuals (mechs, terrain, lighting cones, explosions, radar) are drawn procedurally with PixiJS v8 and HTML5 Canvas, and all sound effects are synthesized on the fly through the Web Audio API—no image or audio files required.

## Controls

- **WASD** — Move
- **Mouse / Left-Click** — Aim and fire
- **Space** — Dash
- **Q / E** — Utility module
- **Alt / Middle-Click** — Tactical ping wheel (`Hold`, `Flank`, `Focus Fire`, `Regroup`)

## Running Locally

Requires [Bun](https://bun.sh/).

```bash
bun install
bun run dev
```

This starts the Colyseus game server on `ws://localhost:2567` and the Vite client on `http://localhost:5173`.

## Useful Commands

```bash
bun run typecheck   # Type-check all workspaces
bun run build       # Build the Vite client
bun test            # Run headless multiplayer and AI integration tests
```

## Project Layout

```text
packages/shared   Colyseus v5 state schemas, Zod message contracts, balance tables, maps
apps/server       Colyseus 0.18 server (20Hz sim), physics, wingman/enemy AI, SQLite + Drizzle DB
apps/client       React + Tailwind cockpit UI, Mech Hangar, PixiJS v8 renderer, Web Audio synth
packages/tests    Headless @colyseus/sdk integration tests (solo pings, co-op AI takeover, stability)
```
