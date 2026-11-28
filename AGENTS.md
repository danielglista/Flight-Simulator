# Flight Simulator

A 2D browser flight simulator: top view + side view of one plane, real geography, ATC radio as gameplay. TypeScript (strict), Vite, Canvas 2D, Vitest. No UI framework, few dependencies. What is built and what is next: the Status section of `docs/CURRENT.md`.

## Commands (run from repo root; Windows/PowerShell)

- `npm run dev`: dev server on port 5173 (`.claude/launch.json` has a `dev` entry).
- `npm test`: all tests, once. One file: `npx vitest run tests/sim.test.ts`.
- `npm run typecheck`: `tsc --noEmit`. `npm run build` = typecheck + Vite build.
- Before calling any change done: `npm run typecheck` and `npm test` must both pass.

## Architecture rules (the ones easy to break)

- **`src/sim/` is headless.** It must not import from `views/`, `input/`, `app/`, the DOM, or the network. Input reaches it only as commands (`sim/commands.ts`); views read state/snapshots and never mutate it.
- **Fixed 60 Hz step; views interpolate** (`sim/interpolate.ts`). No `Math.random`, `Date.now` or `performance.now` inside `sim/`; use seeded RNG passed in, so runs replay.
- **Units:** world meters (x east, y north, z up), SI, radians inside `sim/`. Convert to knots/feet/degrees only at display boundaries. Real, world and displayed values are different things: keep names or types distinct (scales in `src/config/scales.ts`).
- **Tunable numbers go in `src/config/`**, not inline in logic. Colors in `config/palette.ts`.
- Add structure only when needed. Follow the layout in `docs/ARCHITECTURE.md` §3; don't create the planned-but-empty folders (`comms/`, `audio/`, `sim/weather/`, ...) ahead of their milestone.

## Code conventions

- `tsconfig` is strict with `noUncheckedIndexedAccess`, `noUnusedLocals/Parameters`: handle `undefined` from indexing, don't suppress with `!` or `any`.
- State types are `readonly`; step functions return new state rather than mutating.
- New `sim/`, `input/` or pure `views/` behavior gets a test in `tests/<module>.test.ts`: test the behavior, not every helper or error branch. Tests are headless and fast; keep them that way. Canvas drawing itself is checked by eye, not unit-tested.
- Match the style of neighboring files (no formatter is configured yet).

## Keep changes small

- Write the smallest change that does the task. Prefer editing existing code to adding a new helper, layer or abstraction; add one only when a second real caller needs it now.
- No defensive branches for cases that cannot happen yet. Validate data at the file boundary (`tools/map/validate.ts`) for shape and type only; don't add rule checks (counts, limits, allowed combinations) for data authored by hand and checked by eye unless the user asks.
- If the task seems to need more than about 200 changed lines, or a new file in `src/`, say so and ask before building it.

## Reading the user's requests

- **Numbers, ratios and examples the user gives are illustrative unless they say "must", "always" or "exactly".** "Something like 1 town per city" is a starting value, not a rule. Write it in a plan as "start with ...", and don't enforce it in validation, tests or types.
- When a request is open, pick a sensible default, say which in one line, and move on. Ask only when the answer changes what you build.

## How work is organized

- Work proceeds in small steps named by milestone (A1, B1, B2, ...). Before writing code for a step, propose its plan **in chat**, short enough to read in two minutes. Write `docs/<ID>_PLAN.md` only once the user agrees with it.
- **A plan is at most about 400 words**, in these sections only: Goal (two or three sentences), In / Out (short lists), Starting values (the numbers to try, all provisional), Open questions, Done when. No file lists, step lists, risk tables or design essays; the code and the commit say those. Add a Results line or two when the step ends.
- **All numbers in docs and code are provisional.** When a value changes in code, change it in the current plan only if the plan states it. If code and a plan disagree, say so rather than silently picking one.
- Finished plans move to `docs/history/`. Don't read them unless the user points to one. Current plans stay in `docs/`.
- `docs/CURRENT.md` is a short map of present behavior and the one place for project status. Update it in the same change that alters behavior, keeping it under its word limit: edit lines rather than adding paragraphs. Don't copy numbers into it.
- Don't update other docs (`ARCHITECTURE.md`, `GAME_DESIGN.md`, old plans) for routine steps; only when a design rule or milestone changes.
- Don't add features from later milestones; the plans' "Out" tables say where things belong.
- **Do not commit or push unless asked.** When asked, commit message format is `<ID>: short summary` (e.g. `B1: fixed-step loop, keyboard input and pause`).

## Verifying UI changes

Start the `dev` server and look at it in the browser pane; type checks and tests cannot tell you the plane is drawn right. Check the console for errors. If you cannot verify visually, say so instead of claiming it works.

## Where to look

| Need | File |
|---|---|
| What the game is, pillars, scope | `docs/GAME_DESIGN.md` |
| Tech choices, layout, sim loop, units, milestones, open decisions | `docs/ARCHITECTURE.md` |
| What the game does right now, which file owns it, project status | `docs/CURRENT.md` (read this first) |
| The step being built | its `docs/<ID>_PLAN.md` (finished plans: `docs/history/`) |
| Tuning (pitch and roll rates, stall angle, turn multiplier, mass, drag): defaults and slider ranges; live values are `SimState.tuning`, changed by the `tune` command, shown in the debug panel (Backquote) | `src/config/motion.ts` |
| Map, airports, terrain | `src/sim/world/` |
