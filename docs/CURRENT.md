# Current behavior

A map of what the game does now and which file owns it. Detailed numbers live in the code and `src/config/`, not here; read the owner file when you need them.

**Keep this file under about 1,500 words.** One line per behavior. When a step adds something, add a line or extend one; when it changes something, edit the line. No history, no design reasons, no tuning values. The full old version is in git history (before this rewrite, 2026-11-28).

## Status

- **Built:** phases A to D (flight model, ground roll, landing, flaps and gear, the instrument panel, autopilot), E1 to E3 (Mid-Atlantic map, DCA and PHL), E5 (cities), E6 (landmarks), E6B.1 to E6B.4 (two towns, Salisbury airport SBY), E7 (polygon airports, PHL's two runways, taxiways, gates, airport buildings), E8 (sun and shadows), S1 (spatial lookups), S2 (chunked world loading), F1 (Northeast map: New York, Boston, Baltimore; ground only, not flyable).
- **Next:** your look at E6B by hand, then E4 (scale tuning by flying) and the E7 taxi check (`E7_PLAN.md` §11.11).
- **Open decision:** V/S scale, `world` or `altimeter` (`VS_MODE` in `config/display.ts`; then delete the other mode and its debug checkbox).
- **Checks owed by hand:** almost nothing has been flown by a person. Scripted tests fly takeoffs, landings, a circuit and DCA to PHL. Owed: takeoff and landing feel, flaps and gear, the panel at 1280 x 720, taxiing E7, flying past the E6B towns.
- **Tests:** about 935, plus typecheck. The slow 5 m patch test can time out on a busy machine.

## Controls

| Input | Effect | Owner |
|---|---|---|
| A / D | Roll (air), steer (ground). Bank holds when released | `sim/flight/attitude.ts`, `flight/ground.ts` |
| S / W | Nose up / down; on the ground, rotate once fast enough | same |
| Q / E | Throttle lever; the engine follows with a lag, slow from idle | `sim/flight/forces.ts` |
| Space | Wings level (air), brakes while held (ground) | `sim/flight/attitude.ts`, `flight/ground.ts` |
| F / R | Flaps out / in (up, 1, 2) | `sim/flight/wing.ts` |
| G | Gear up / down (refused on the ground) | `sim/flight/gear.ts` |
| `[` `]` / `-` `=` | Heading bug / altitude bug | `views/headingBug.ts`, `views/altitudeBug.ts` |
| `,` `.` | Autopilot speed target | `sim/flight/autopilot.ts` |
| Z, or click HDG / ALT / SPD lamps | Autopilot all on / off, or one mode | `app/apLamps.ts` |
| `1` `2` / `3` `4`, or on-screen `-` `+` | Top / side view zoom | `app/zoomButtons.ts` |
| C | Recenter top view | `views/followCamera.ts` |
| Enter | Restart after a crash or after landing and stopping | `sim/step.ts` |
| P | Pause (also on blur) | `app/pause.ts` |
| Backquote | Debug panel: starts, tuning sliders, flight state, sun, timing | `app/debugPanel.ts` |
| Top-view click / drag / wheel | Place plane / pan / zoom | `input/mapPointer.ts` |
| Side-view drag / wheel | Rotate heading / zoom | `input/sidePointer.ts` |
| HSI click | Runway menu (pick an approach runway) | `app/runwayMenu.ts` |

Keys are physical (`event.code`); text fields never steer. Input bindings: `input/keyboard.ts`, `input/keyState.ts`.

**URL options:** `?map=test` (old test island), `?airport=PHL|SBY`, `?start=runway|final|air`. Default: DCA runway 01, gear down.

## Simulation (`src/sim/`, headless)

- `state.ts`: `SimState` (craft, controls, crash, tuning, start, touchdown, autopilot, sun clock). `step.ts`: one 1/60 s step; ground step or air step.
- `commands.ts`: the only way in.
- `flight/`: `aero.ts` (lift, drag, stall), `forces.ts`, `attitude.ts`, `ground.ts` (ground roll, brakes, spoilers, touchdown check), `wing.ts` (flaps), `gear.ts` (gear, gear warning), `vspeeds.ts`, `trim.ts`, `terrain.ts` (terrain-ahead warning), `stability.ts` and `autopilot.ts`.
- `contact.ts`: ground contact. A failed touchdown check is a crash; buildings and landmarks are solid (`world/obstacles.ts`).
- `sun.ts`: a 12 min day, sunrise to sunset, then back to sunrise.
- `world/`: the map at runtime (`mapFile.ts`), airports (`airport.ts`, `midAtlantic.ts`, `midAtlanticBuildings.ts`), starts (`startList.ts`, `starts.ts`), ground kind, test island (`testMap.ts`).
- Streaming (S2): `world/regions.ts` holds the loaded regions, and terrain and obstacle lookups read through them (flat and dry where nothing is loaded). `app/loop.ts` runs no step until the regions round the plane are in; start, restart and click-to-place wait the same way, behind the loading cover.
- Lookups cost what is near, not the whole map: `bucketsOf` in `world/grid.ts` files airports, patches, buildings and landmarks (short lists are just walked). Scaling check: `node tools/bench.mjs`.
- On purpose: no wind, no spins, no damage.

## App and views

- `app/loop.ts`: fixed 60 Hz loop that owns `SimState`; views get an interpolated snapshot. `main.ts` owns view state (bugs, zoom, runway selection, takeoff mode).
- `views/topView.ts`: terrain, airports (`airportLayer.ts`), cities (`cityLayer.ts`), roads (`roadLayer.ts`), landmarks, plane, shadow, compass ring and turn line, approach center line, route readout (`route.ts`).
- `views/sideView.ts`: terrain slice along the heading (backdrop: silhouette layers, or under a debug switch a cell-by-cell sweep in map colors, `SIDE_SWEEP`), buildings and landmarks (`sideBuildings.ts`, `sideLandmarks.ts`), plane, altitude bug and tape, glide path (`approach.ts`).
- Zoom: each view switches zoom by phase (ground, approach, air) or height band (`views/zoomGate.ts`).
- `views/instruments.ts` and `views/gauges/`: power (N1), airspeed with V-speed marks, horizon, flaps and gear, altimeter, V/S, HSI (`hsi.ts`, `hsiData.ts`), lamps, sun clock. Takeoff call-outs: `views/takeoffStrip.ts`.
- Headings on screen are magnetic (`views/magnetic.ts`); the sim and map are true.
- Colors in `config/palette.ts`; display constants in `config/display.ts`.

## The map

- Built offline: `node tools/build-map.mjs` reads `data/map/*.json` and writes `public/maps/mid-atlantic/`: an index and one file per region and patch (`tools/map/split.ts`, read by `sim/world/mapFile.ts`). **Rebuild after changing map data.** Cell positions (the slow warp inverse) are cached in `tools/out/cache/` while the warp inputs stay the same; `--no-cache` skips it. Validation in `tools/map/validate.ts`; the build and the tests check that airports sit dry and level.
- The game loads a ring of regions round the plane and drops far ones (`app/stream.ts`, sizes in `config/map.ts`); the debug panel can shrink the ring. Free look past it shows flat sea.
- Warp (`tools/map/warp.ts`, `place.ts`): city rings add where they overlap; New York has its own scale and ring, Boston an oval power curve, two bands of land shift everything past Philadelphia (`scales.json` `slabs`), and Manhattan is a stamp (`places.json` `stamps`). Baltimore is a small city drawn in `districts.json` under DC. Round New York and Boston the build moves highways off the drawn water, keeps short wet crossings as bridges and cuts long ones and tunnels (`tools/build-map.mjs`).
- Scales (`config/scales.ts`): distance 1:25, height 1:5, airports 1:2, buildings plan 1:2.5 and height 1:3.
- Cities: districts and housing density (`data/map/districts.json`, `tools/map/districts.ts`), generated buildings (`tools/map/buildings.ts`), highways (real data, redrawn by hand round Philadelphia: `data/map/roads.json`, `tools/map/roads.ts`), landmarks (`data/map/landmarks.json`).
- Towns: Salisbury and Frederick (`data/map/towns.json`), built from kit pieces (`data/map/kit.json`) plus houses (`tools/map/towns.ts`).
- Airports: DCA (01/19), PHL (09R/27L, 09L/27R), SBY (05/23). JFK and Logan have ground only and no layout, so the game leaves them out (`midAtlanticAirports`). Ground polygons in `data/map/places.json`; taxiways, gates and buildings in `sim/world/midAtlantic.ts` and `midAtlanticBuildings.ts`. Markings only: nothing checks hold-short or gates.

## Not built yet

Scale tuning (E4), jet bridges, taxi routes and gate starts (G4), ATC and LLM (F), weather and traffic (G), audio (H).
