# Flight Simulator: Architecture

How the game is put together, the rules that keep it that way, and the roadmap. Companion to [GAME_DESIGN.md](GAME_DESIGN.md). What is built now and which file owns it: [CURRENT.md](CURRENT.md). Details of built systems live in the code; this file keeps the shape and the plans for what is not built. Update it only when a rule, a milestone or a planned design changes. All numbers are provisional.

## 1. Goals

1. **Headless simulation.** Physics, and later ATC, traffic and weather, run without a screen, so they can be tested quickly.
2. **Tunable.** Scales and arcade allowances live in config and can change while the game runs.
3. **Responsive.** Nothing in the flight loop waits on the network or the LLM.
4. **Small.** Few dependencies, and no structure before it is needed.

Desktop browser, one window, single player.

## 2. Technology

TypeScript (strict), Vite, Canvas 2D for the views and instruments, HTML and CSS for the terminal and menus, no UI framework, Vitest (Playwright later), Web Audio (H3), the Claude API for language (F7), static hosting. Phaser or PixiJS only if Canvas 2D misses its performance target; drawing stays behind the view modules so the simulation would not change.

## 3. Overview

```text
 keyboard ---> INPUT ---> commands ---+
                                     v
 terminal ---> COMMS ---> intents --> SIMULATION (fixed step, headless)
                 |                    flight | weather | traffic | ATC
                 | free text                 |
                 v                           | snapshots + events
            CLAUDE API                       v
            (optional)          VIEWS: top | side | instruments
                                TERMINAL | AUDIO | DEBRIEF
```

- **Commands and intents are the only ways in.** **Snapshots and events are the only ways out.** Views read them and never change the simulation.
- `sim/` imports nothing from the browser, views, input or network.

### Project layout

```text
src/
  app/        startup, main loop, debug panel, menus
  config/     scales, tuning, display constants, palette
  sim/        state, step, commands, contact
    flight/   forces, ground handling, autopilot
    world/    map at runtime, airports, starts
    weather/  planned (G6)
    traffic/  planned (G1)
    atc/      planned (F)
  comms/      planned (F): quick replies, parser, LLM client
  input/      key bindings, pointers
  views/      top, side, instruments and gauges
  audio/      planned (H3)
data/map/     authored map data (JSON) and sources
public/maps/  the built map file
tools/        map build scripts
tests/
```

Don't create the planned folders before their milestone.

## 4. Simulation loop

- Fixed 60 Hz step; rendering interpolates between the last two states. At most 5 steps per frame; the rest is dropped.
- Losing focus or hiding the tab pauses the game and clears held keys.
- No `Math.random` or clocks in `sim/`. Seeded random numbers, one stream per system, so a seed plus timed commands replays a run. LLM results will be recorded as intents, so replay never calls it.
- Planned order within a step: commands, weather, player flight, traffic, ATC, grading, events. ATC, traffic and grading may run at 5 to 10 Hz.

## 5. Coordinates and scale

- **World meters** (x east, y north, z up), SI and radians in the sim. Knots, feet, nautical miles and degrees only at display and ATC boundaries.
- **Real, world and displayed values are different things.** Keep names or types distinct; mixed units are the likeliest bug.
- Each quantity has its own scale (`src/config/scales.ts`, `data/map/scales.json`): distance between places, airports, city cores, building height, altitude. Airspeed, wind and V/S are unscaled.
- Runway and taxi distances use the airport scale, never the distance scale.
- One projection for the whole country, cylindrical, true at 39 N, centered on 96 W (`tools/map/project.ts`), so map sections can join later. Around each city a warp squeezes the land between the city core and the surroundings.
- Headings: the sim and map are true; everything shown is magnetic.

## 6. Flight model

- A point-mass model in `sim/flight/`: lift and drag from angle of attack (one smooth curve through the stall, no state machine, no randomness), thrust with spool lag, weight; banked lift turns the plane, scaled by a turn multiplier that never changes energy. Air density uses displayed altitude.
- Keys command pitch and roll rates; attitude holds where released. Arcade allowances (turn help, ground thrust, forgiving touchdown) are tunable values in `src/config/`, not special cases in logic.
- Planned: wind adds to the air velocity (G6); rain lengthens braking (G7).

## 7. World and map data

- **Built offline.** `tools/build-map.mjs` turns `data/map/*.json` and public data (sources in `data/map/SOURCES.md`) into the map files in `public/maps/`: a small index and one binary file per region, loaded around the plane. The game downloads nothing from map services. Data is for entertainment, not navigation.
- **Grid:** a base grid of cells holding ground elevation (real meters), a terrain code and inland water depth, with finer patches over airports and city cores. Open sea is any ground below sea level. Lookups: `groundAt`, `waterLevelAt`, `heightAt`; views and collision use the same functions.
- **Airports:** ground polygons leveled into the map, plus exact objects for runways, taxiway lines, gates and buildings, so logic ("am I on runway 01?") does not depend on the grid.
- **Objects:** buildings, landmarks and town pieces are solids with heights, drawn in both views and hit the same way.
- **Planned (G4):** a taxi graph with nodes, edges and hold-short points, used by the player's taxi routes and AI traffic.

## 8. Views

- Both views draw the same interpolated snapshot.
- The top view caches terrain and building tiles to offscreen canvases; the side view samples terrain along the heading each frame.
- Draw at a low internal resolution and scale by whole numbers where possible. Terminal text stays sharp.
- Important instrument values also exist as hidden text for screen readers.
- Supported minimum window: 1280 x 720.

## 9. Weather and traffic (planned, G)

**Weather** exposes `weatherAt(position, time)`: wind, turbulence, visibility, cloud, rain. A preset defines origin, destination and en-route conditions, blended by position, plus moving storm cells. Physics, views and ATC all use this one query.

**Traffic** uses the same coordinates with a simple path-following model (speed, climb and turn limits, no stall physics). Aircraft follow a route and obey ATC. On the ground they use the taxi graph and reserve runway segments.

**Conflict detection** predicts closest approach from relative position and velocity and alerts on time and predicted separation. Vertical separation in displayed feet; horizontal thresholds in tuned world distance.

## 10. ATC (planned, F)

ATC is rules-based and owns all clearances.

```ts
interface Clearance {
  id: string;
  heading?: number;
  altitudeFt?: number;        // displayed
  speedKt?: number;
  runway?: string;
  action?: 'pushback' | 'taxi' | 'takeoff' | 'approach' | 'land' | 'goAround';
  status: 'issued' | 'readBack' | 'active' | 'done' | 'cancelled';
}
```

| Part | Job |
|---|---|
| Flight controller | State machine per aircraft: gate, taxi, departure, en route, arrival, landed |
| Checklist | Data-driven items with trigger, completion test and phase |
| Clearance manager | Issues, replaces and tracks readbacks |
| Runway manager | Occupancy and sequence |
| Deviation monitor | Grace period, merge, shared cooldown |
| Safety monitor | Conflict, terrain, occupied runway, go-around; own repeat limits |
| Radio queue | One speaker at a time, by priority; drops stale messages |
| Phrasebook | Structured messages to text templates |

A critical readback is checked from structured data: the player's parsed values against the issued clearance.

**Co-pilot assist** (F6) shares the autopilot's stability test (`sim/flight/stability.ts`): assist engages only after stable flight holds briefly, never touches throttle, and hands back control with a call-out on danger. Typing focus moves back to flying, held keys clear, the draft text is kept.

## 11. Communication and LLM (planned, F)

```text
quick reply ----------------------------> Intent --+
typed text -> parser -- match ----------> Intent --+-> validate -> simulation
                  \-- no match -> LLM --> Intent --+
                                  \-- fail/unsure -> "Say again" + suggestions
```

```ts
type Intent =
  | { kind: 'readback'; clearanceId: string; heading?: number; altitudeFt?: number }
  | { kind: 'request'; what: 'altitude' | 'vectors' | 'deviation' | 'landing'; value?: number }
  | { kind: 'sayAgain' }
  | { kind: 'unable' }
  | { kind: 'smallTalk'; to: 'copilot' | 'ground' };
```

- **LLM roles:** interpret free text into one allowed intent (structured output) or `unknown`; voice short co-pilot and ground crew lines from supplied facts.
- **Safeguards:** the LLM cannot call simulation functions; every result is schema-checked and validated against game rules. Clearances and safety calls use templates; LLM voice never carries operational numbers. Each request carries a context number and late results are discarded. Time out after about 2.5 s with a fallback. Player text is untrusted: limit length, render as plain text. Spending limit on the API account, no automatic retries.
- **The key:** in development the Vite dev server forwards calls with the key in a git-ignored `.env`. A public release chooses later between the player's own key in the browser and a small serverless function. An adapter hides the difference.
- **Model:** `claude-haiku-5-5` by default, a config setting. Try a larger one only if it misreads real player phrases too often.

## 12. Saving and debugging

- Settings and best grades in `localStorage`, versioned. No accounts in the MVP.
- The debug panel (Backquote) grows with each system: tuning sliders, flight state, frame timing; later ATC state, conflict predictions, weather override, replay export.

## 13. Testing

- Headless and fast: unit tests for conversions and models, simulation tests (level flight, stall and recovery, landing), scripted flights between airports.
- Planned: ATC (checklist completes, cooldown prevents spam, safety calls bypass it), co-pilot (no rescue, no toggle exploit), LLM (recorded good, malformed, slow and hostile responses), a browser smoke flight.
- Invariants: no NaN, no tunnelling through terrain, no ATC message without a current reason, playable with the LLM off.
- Targets: 60 fps on an ordinary laptop, sim step under 2 ms, all drawing under 8 ms, initial download under 10 MB.

## 14. Milestones

Each step is small, ends with something to see or try, and leaves the game runnable. Steps can be reordered or split. Placeholder art until phase H. Which steps are built: CURRENT.md, Status.

| Phase | Steps |
|---|---|
| **A. See the world** (built) | Layout, hand-made grid, side view, one airport |
| **B. Move a plane** (built) | Fixed-step loop, plane in both views, climb and crash, readouts and debug panel |
| **C. Make it fly** (built) | Thrust and drag, lift and stall, banked turns, takeoff, landing, flaps, gear and brakes |
| **D. Cockpit** (built) | Gauges, horizon, compass, V/S, levers and lights, autopilot hold |

### E. Go somewhere
| # | Step | Done when |
|---|---|---|
| E1 to E3 | Built: map build, real geography, DCA and PHL in the game | Player can fly DCA to PHL and land |
| E4 | Scale tuning by flying | The trip feels right; scales are fixed for now |
| E5, E6 | Built: cities, landmarks; E6B towns and SBY ([E6B_PLAN.md](E6B_PLAN.md)) | DC and Philly are told apart at a glance |
| E7 | Built: polygon airports and their layouts ([E7_PLAN.md](E7_PLAN.md)); taxi check by hand owed | Airports can be taxied from runway to gate |
| E8 | Built: sun and shadows | Shadows follow a sun that crosses the sky |

### F. Talk
| # | Step | Done when |
|---|---|---|
| F1 | Terminal with scripted messages | Messages appear as the flight progresses |
| F2 | Quick replies | Player can acknowledge a takeoff clearance |
| F3 | Clearance rules and core checklist | A full flight can be flown under ATC |
| F4 | Deviation comments with cooldown | Straying gets a response without spam |
| F5 | Typed keywords | `request FL280` works |
| F6 | Co-pilot assist while typing | Helps in stable flight, never rescues |
| F7 | Claude API for co-pilot small talk | Replies arrive; switching it off breaks nothing |
| F8 | Claude API for free-text requests | Plain English becomes a valid request |

### G. Bring it to life
| # | Step | Done when |
|---|---|---|
| G1 | One AI plane on a route | Visible in both views |
| G2 | More traffic and advisories | ATC warns about a conflict |
| G3 | Runway occupancy | Landing and departing planes take turns |
| G4 | Gates and taxi routes | Player can taxi to the runway |
| G5 | Ground control, pushback and ground crew | Gate-to-gate flight works |
| G6 | Wind | Crosswind affects track and landing |
| G7 | Cloud, visibility and rain | Conditions change how the player flies |
| G8 | Turbulence and storms | Player can ask to go around a storm |

### H. Finish
| # | Step | Done when |
|---|---|---|
| H1 | 16-bit art sample for one scene | The look is agreed |
| H2 | Art pass on terrain, aircraft and cockpit | Placeholders are gone |
| H3 | Sound | Engine and alerts work |
| H4 | Debrief and grades | Flight ends with a score |
| H5 | Menus, saving and playtest | MVP success criteria are tested |

H1 can be pulled forward at any time.

### S. Scale up (toward a whole-USA map)
| # | Step | Done when |
|---|---|---|
| S1 | Spatial lookups ([S1_PLAN.md](S1_PLAN.md)) | Lookup and draw cost do not grow with map size |
| S2 | Chunked world loading ([S2_PLAN.md](S2_PLAN.md)) | The world loads and drops by region around the plane |
| Later | Level of detail, bounded caches and more ([SCALING_IDEAS.md](SCALING_IDEAS.md)) | Each gets its own step and plan |

S steps can go in between other phases; they change no gameplay.

## 15. Decisions and open questions

**Accepted:** TypeScript and Vite; Canvas 2D for views and instruments, HTML for terminal and menus; headless fixed-step simulation; one set of world coordinates; rules-based ATC, with the Claude API only interpreting language and adding voice; grid world with airport objects; `claude-haiku-5-5` behind an adapter.

**Open:**
- V/S scale, `world` or `altimeter`: decide by flying (`VS_MODE` in `config/display.ts`).
- Scales: fixed by E4, by feel.
- Internal resolution and final palette: H1.
- API key for a public release, hosting, a desktop version: later.

Game-level questions: [GAME_DESIGN.md](GAME_DESIGN.md) §9.
