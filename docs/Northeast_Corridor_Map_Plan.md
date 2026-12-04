# Northeast Corridor map

**Status:** plan only. The mock-up (throwaway, `tools/out/ne-mockup/`, not in git) is **not approved**. No map data or game code has changed.

## Goal

Extend the map up the Northeast Corridor to New York and Boston, and add Baltimore as a small city. DC and Philadelphia stay as they are. New York must feel much larger than Philadelphia. A mock-up is approved before any map or game change.

Rule: land enlarged round a city keeps its real shape, even if proportions are off. Hence one even scale over the whole city, with Manhattan stamped on top.

## In

1. **Mock-up** for approval: whole map plus close-ups of New York, Boston and Baltimore.
2. **Warp:** city rings may overlap and add together. Two bands across the map pay for the bigger New York: one adds land between Philadelphia and New York, one removes land across Connecticut.
3. **New York:** 1:9 out to 27 km from the Upper Bay (40.68 N, 74.01 W), easing to 1:25 by a 120 km ring. Manhattan south of 110th Street is a stamp (as airports are) at 1:4. Harlem and north Manhattan count as an outer borough. Downtown zones for Jersey City, Downtown Brooklyn and Long Island City.
4. **Box:** grow north and east only.
5. **Water, districts, highways:** public coastline for New York; the Hudson hand-drawn from the city to Albany and off the north edge (extended later); hand-drawn Boston Harbor, Charles River and Baltimore harbor; sources already used.
6. **Baltimore:** small city of `E6B_PLAN.md` §4.1B and §4.5, no airport.
7. **Airports:** ground reserved for JFK (one runway, an apron) and Logan.

## Out

- Flyable JFK and Logan, LaGuardia, landmarks, towns, small-city kit pieces
- Richmond, Newark airport, scale tuning
- Changing DC's or Philadelphia's warp

## Starting values

All provisional. DC, Philadelphia and Boston stay 1:4 with today's radii.

- Bands, along the line between two cities (real km from the first): +1.5 world km from 8 to 105 out of Philadelphia; -1.5 world km from 125 to 215 out of New York toward Boston. Without the first, 1:9 folds the land.
- Worst squeeze about 1:128, accepted. Philadelphia's center and DC do not move; Philadelphia's towns past 8 km shift by tens of meters.
- Game distances: Philadelphia to New York 7.0 km (was 5.3), New York to Boston 10.8 km (was 12.5). Map about 29.7 x 25.6 km (box north 43.06, east 69.81 W). Manhattan south of 110th: 2.75 x 0.9 km.
- Dropped: a circular warp (folds), a separate east-west and north-south warp (map grows 80%), Manhattan 1:5 over a 1:12 base (distorts Staten Island), a squeezed Connecticut disc (cannot shorten the distance).

## Open questions

- 24 sample points round Manhattan's stamp edge test as folded; none seen. Check before building.
- Staten Island is the right shape but small. Enough?
- Long Island pinches to a sliver east of Nassau (the 1:9 to 1:73 ramp is too short; a longer one does not fit the ring). Hand-draw a tapered island? See the mock-up.
- Does Boston show the same curving?
- Logan's north approach leaves the map. Extending to about 43.4 N needs three NOAA elevation tiles (about 0.6 MB); ask before downloading.
- Is one runway the right JFK reservation?

## Done when

You have approved the mock-up; the extended map builds and tests pass; DC, Philadelphia and their airports look and fly as before; New York, Boston and Baltimore are recognizable from the air.
