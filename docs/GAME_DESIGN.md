# Flight Simulator: Game Design

What the game is meant to be and how it should play. It holds intent, not implementation: what is built is in [CURRENT.md](CURRENT.md), how it is built in [ARCHITECTURE.md](ARCHITECTURE.md), and tuning values in `src/config/`. Update this file only when a design decision changes. All numbers are provisional.

## 1. Overview

A 2D flight simulator with believable physics, real geography and real radio procedures, condensed into flights that take minutes. The player flies using a top-down view and a side view together, and talks to ATC and other characters through a text terminal.

**Core experience:** you are busy in the way a pilot is busy. You manage energy, altitude, heading and radio calls, in a short session with a retro pixel look.

### Design pillars

1. **Real principles, simplified workload.** Lift, drag, stalls and energy matter. Switch-by-switch procedures do not.
2. **Snappy.** Little dead time. Real flights of hours become flights of minutes; there is no fixed duration to hit.
3. **Two views, one airplane.** The top view answers "where am I going?" The side view answers "how high, how fast, how steep?" Both are needed to fly well.
4. **The radio is gameplay.** Clearances affect how you fly, and characters respond to what you do.

**Complexity target:** more than Grand Theft Auto, less than Microsoft Flight Simulator. A new player should complete a flight within their first few attempts.

## 2. Core loop

1. **Pick a flight:** origin, destination, aircraft.
2. **Get clearance and weather:** route, initial altitude, squawk code, conditions.
3. **Push back and taxi** to the assigned runway.
4. **Take off and climb,** following ATC instructions.
5. **Cruise:** navigate, handle weather, traffic and handoffs.
6. **Descend and approach:** speed, altitude and heading get tight.
7. **Land and taxi in,** then receive a debrief.
8. **Fly again,** from the new airport or another route.

**Debrief grades:** touchdown rate, centerline and touchdown point, ATC compliance, separation, flight time.

**Failure:** crash, overrun, or stall into terrain. Restart is near-instant. ATC violations lower the grade but do not end the flight.

## 3. Screens and look

Four panels in one window: top view and side view side by side at equal size, with the instrument panel and the comms terminal below them.

- **Top view:** the map, airports, traffic and route around the plane; zoom follows the flight phase, with manual override.
- **Side view:** a vertical slice of the world along the heading, plane facing right; it zooms in on approach so the flare can be judged.
- **Instruments:** a graphical 16-bit cockpit panel. Gauges come first and numbers support them.
- **Comms terminal:** a scrolling radio log labelled by speaker (`TWR`, `DEP`, `CTR`, `APP`, `COPILOT`, `GROUND`), quick replies on number keys, typed input on `Tab`. The current clearance stays pinned at the top.
- **Look:** 16-bit era pixel art, limited palettes, one palette across all panels, nearest-neighbor scaling.

## 4. World

Real place names and recognizable geography, simplified: land, water, mountains, cities, roads, buildings, airports.

- **Separate scales.** One scale cannot serve everything (at 1:40 a 7,000 ft runway would be 175 ft long), so distance between places, airports, cities, building height and altitude each get their own scale. Airspeed is real. The values are in `src/config/scales.ts` and the map data, and are tuned by feel (E4).
- **World vs displayed units:** the physics uses world units; the player and ATC see real feet and nautical miles.
- **Consequences:** nearby airports would collide, so one airport per metro area at first. Cities and roads are symbolic, with landmarks. Slopes look steeper than real, which suits the side view.
- **Sun:** crosses the sky and shadows follow it. No night yet.
- **Weather (planned):** wind (drift, active runway, crosswind), cloud and visibility (instruments matter), rain (visibility, braking), turbulence, storm cells (ask to deviate). Chosen per flight from presets; origin and destination may differ.

## 5. Flying

- **Physics:** lift, drag, thrust with spool lag, weight; banked lift turns the plane, so steep turns cost energy. Coordinated turns only; no spins, no center of gravity, no fuel or failures yet.
- **Arcade allowances** are explicit and tunable: faster turns, stronger ground acceleration, attitude that holds where released, turn help in shallow banks, forgiving touchdowns. A dangerous state never rescues itself.
- **Controls:** keyboard first, gamepad later. The current keys are listed in CURRENT.md.
- **Aircraft:** one fictional twin-engine regional jet. Later: light prop, turboprop, airliner.

### Co-pilot assist while typing (planned)

Typing moves the keys to the terminal, so the co-pilot takes over **to an extent**: a steady pair of hands, not a rescue.

| Situation when typing starts | What the co-pilot does |
|---|---|
| Stable flight | Holds heading and the current altitude, climb or descent |
| Mild bank or pitch | Gently levels the wings, then holds |
| Stall, steep bank, dive, or any warning | **No help.** Controls go neutral and the plane keeps its momentum |
| Takeoff roll, flare, landing roll | No help; controls go neutral |
| Taxiing | Holds course and speed; does not steer or stop |

- It never adds throttle, avoids terrain or traffic, flies a clearance or lands.
- If a stable situation turns dangerous, it calls it out and hands control back. `Esc` returns control at once.
- Toggling the terminal must not work as an escape. The autopilot uses the same "stable only" rule.

## 6. ATC and communication (planned)

**Principle: the game decides; language only expresses.** Rules-based ATC issues every clearance. The parser and the LLM interpret the player and add voice; they cannot invent clearances or change game state.

**Flow:** Clearance, Ground, Tower, Departure, Center, Approach, Tower, Ground. Instructions: pushback and taxi, takeoff and landing clearance, heading, altitude, speed, handoff, approach clearance, go-around, traffic and weather advisories.

```text
TWR      Skylark 214, wind calm, runway 1, cleared for takeoff.
YOU      Cleared for takeoff runway 1, Skylark 214.
DEP      Skylark 214, radar contact. Turn left heading 290, climb FL240.
```

**Checklist, not a call count.** Every flight has core items (route clearance, pushback, taxi, takeoff, initial heading and altitude, cruise, descent, approach, landing, taxi to gate); longer or busier flights add more (handoffs, traffic, weather deviation, holding, go-around). Short flights combine items into one call. The player sees the checklist; a correct readback is one key press.

**Deviations:** ATC may comment when the player strays. A shared cooldown prevents spam, deviations that happen together merge, small ones get a grace period, and safety-critical calls bypass the cooldown with their own repeat limits. Deviations lower the grade. Traffic warnings trigger on time to conflict, not distance.

**Understanding the player:** three layers: quick replies, a keyword parser (`request FL280`, `say again`, `unable`), and an LLM that maps free text to a supported intent and gives characters personality. The game stays playable without the LLM, and routine ATC never waits on it. Build the LLM first for the co-pilot and ground crew, then for free-text ATC requests.

**Other traffic:** AI aircraft on simple routes under the same ATC rules, with simplified physics.

## 7. MVP

**Goal:** prove that flying with two linked views while handling the radio is fun for one complete, condensed gate-to-gate trip.

| In | Out (later) |
|---|---|
| One route and its return (see open question 1) | More airports; national map |
| One regional jet | More aircraft |
| Top view, side view, instruments, terminal | Multiple windows |
| Physics with stalls | Fuel, failures |
| Preset weather | Live weather |
| Simplified terrain, cities, roads | Night, seasons |
| Gate to gate: pushback, taxi, ground crew dialogue | Full ground services |
| Rules-based ATC, checklist, quick replies, parser | Voice |
| LLM for co-pilot, ground crew and free text, with fallback | LLM for every character |
| Limited co-pilot assist; basic autopilot hold | Flight management |
| A few AI aircraft | Dense traffic |
| Landing grade and debrief | Career, economy |
| Placeholder 16-bit art; engine and alert sounds | Final art, music |

### Success criteria
- Testers describe flights as snappy, with little dead time.
- A new player lands successfully within 5 attempts.
- Stalls, climbs and turns behave in ways a player can predict.
- Players use both views, not just one.
- Radio adds tension without making players lose control.
- Testers choose to fly a second time.

## 8. Risks

| Risk | Response |
|---|---|
| Two views split attention | Test early; emphasize the more useful view by phase |
| Mixed scales feel wrong | Every scale and multiplier configurable |
| Flying and typing overload the player | Quick replies, pinned clearance, co-pilot hold |
| Condensed flights leave little room for ATC | Combine or shorten calls; tune scale |
| LLM slow, costly or unreliable | Never authoritative; always a fallback |
| Taxiing drags | Short routes, enlarged aprons |
| Scope growth | The MVP table is the boundary |

## 9. Open questions

1. **MVP route:** the original plan was DCA to Chicago (ORD); the map built so far is the Mid-Atlantic (DCA, PHL, SBY). *Working assumption: the Mid-Atlantic is the MVP map, DCA to PHL the MVP route.*
2. **Long-term mode:** free flight, missions, or an airline career?
3. **Multiplayer:** *working assumption: no.*
4. **Title:** to be decided.

## 10. Decisions

- **Platform:** desktop browser with a keyboard; a packaged desktop version later.
- **Layout:** top and side views side by side, one window.
- **Art:** 16-bit era.
- **Scale:** separate scales per quantity, tuned by feel; no target flight duration.
- **MVP scope:** taxiing, weather and LLM communication are core.
- **Co-pilot:** limited help while typing, no rescue from danger.
- **ATC:** checklist-driven calls; deviation comments limited by a cooldown.
