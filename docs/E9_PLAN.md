# E9 plan: side view terrain with more shape

## Goal

Make the side view more interesting without letting it lie about height. The top view owns position across the ground; the side view owns height above what is below and around the plane. Decoration may add detail but must never move where the ground appears to be.

## In

1. **Terrain sweep at tilt 0**, on by default: ground out to the sweep depth beside the track, drawn at its true height in map colors.
2. **Distance haze**: farther sweep ground fades toward the sky color, so ridges layer without being drawn higher.
3. **Things on the ground at the track**: trees on forest, hedgerows between fields, houses and barns from building data, poles along roads, rail crossings, bridges over rivers. Cities as a quiet roofline.
4. **Underground cross-section**: a topsoil band colored by the land cover above it (loam, sand, rock, city grey), then dithered darker steps toward the bottom. Bridge piers into riverbeds, kept rare.
5. **Camera framing**: check how much of the view sits underground at cruise and near the ground; clamp it if it wastes space.
6. Calmer water: bridge short dry gaps, taper depth at the banks.

## Out

- Tilt as the look (kept as a debug slider; see open questions), sweep buildings, 3D perspective.
- Ground ruler (distance ticks and names of towns, rivers, roads and airports in the underground band): its own step after E9.
- Faint far horizon silhouette with parallax: only if 1 to 4 still feel dead.
- Clouds and sky lighting: weather milestone.

## Starting values

- Sweep depth 1,500 world m, pixels 3 screen px, terrain palette, tilt 0
- Haze: 3 dithered steps
- Topsoil band 4 backdrop pixels, then 3 darker steps
- Ground line no higher than 85% down the view

## Open questions

- If flat land still looks dead: a 20 to 30 px tilt on terrain only, with haze, as a fallback?
- Does the ground band need its height once the ruler exists, or should it shrink?
- Fast enough for 60 fps over a city?

## Done when

Flying past a ridge, flat farmland and Philadelphia, the side view reads its height at a glance, flat land does not look empty, tests and typecheck pass, frame time is measured, and you've said what to keep.

## Results

Prototype (before this plan): the sweep with the pixel palette draws in about 19 ms in the throttled pane (present layers 17 ms). Tilt adds a lot over flat land, but draws far ground too high, crowds cities and looks telephoto at high zoom, so it is dropped as the look. Sweep buildings read well over Philadelphia but are too busy.
