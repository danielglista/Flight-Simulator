import type { PointKm } from './project';

/** Radii of the city warp, in real km from the city center (E_PLAN §4.3). */
export interface WarpShape {
  /** Core ends here; slope is 1/cityCore inside. */
  readonly coreKm: number;
  /** First ramp ends here; the plateau begins. */
  readonly rampKm: number;
  /** The plateau ends here; the second ramp begins. */
  readonly plateauEndKm: number;
  /** Beyond this the map is unwarped. */
  readonly ringKm: number;
}

export const DEFAULT_SHAPE: WarpShape = { coreKm: 4, rampKm: 8, plateauEndKm: 80, ringKm: 90 };

export class WarpError extends Error {}

/** Real distance from a city center to world distance, both in km. Slope is linear across each ramp. */
export interface CityProfile {
  /** World km per real km on the plateau. */
  readonly plateau: number;
  readonly shape: WarpShape;
  /** Real km to world km. */
  readonly f: (rKm: number) => number;
  /** World km to real km. */
  readonly inverse: (wKm: number) => number;
  /** d f / d r. */
  readonly slope: (rKm: number) => number;
}

export function makeProfile(geoDistance: number, cityCore: number, shape: WarpShape = DEFAULT_SHAPE): CityProfile {
  const { coreKm: a, rampKm: b, plateauEndKm: c, ringKm: R } = shape;
  if (!(0 < a && a < b && b < c && c < R)) {
    throw new WarpError(`warp radii must satisfy 0 < core < ramp < plateau end < ring, got ${a}, ${b}, ${c}, ${R}`);
  }
  if (!(geoDistance > 0) || !(cityCore > 0)) throw new WarpError('geoDistance and cityCore must be positive');
  const s0 = 1 / cityCore;
  const sg = 1 / geoDistance;
  // The ring must end exactly where unwarped space would put it: f(R) = R * sg. Solve for the plateau slope.
  const k = (b - a) / 2 + (c - b) + (R - c) / 2;
  const p = (R * sg - (a + (b - a) / 2) * s0 - ((R - c) / 2) * sg) / k;
  if (!(p > 0)) {
    throw new WarpError(
      `the ${R} km ring is too small for 1:${cityCore} cores at 1:${geoDistance}: plateau slope would be ${p.toFixed(4)}`,
    );
  }

  const radii = [0, a, b, c, R];
  const slopes = [s0, s0, p, p, sg];
  // f at each breakpoint
  const values = [0];
  for (let i = 1; i < radii.length; i++) {
    const len = (radii[i] as number) - (radii[i - 1] as number);
    values.push((values[i - 1] as number) + (len * ((slopes[i - 1] as number) + (slopes[i] as number))) / 2);
  }
  const ringWorld = values[4] as number;

  const f = (r: number): number => {
    if (r >= R) return ringWorld + (r - R) * sg;
    if (r <= 0) return r * s0;
    let i = 1;
    while (i < radii.length - 1 && r > (radii[i] as number)) i++;
    const r0 = radii[i - 1] as number;
    const len = (radii[i] as number) - r0;
    const s0i = slopes[i - 1] as number;
    const s1i = slopes[i] as number;
    const t = r - r0;
    return (values[i - 1] as number) + s0i * t + ((s1i - s0i) / (2 * len)) * t * t;
  };

  const slope = (r: number): number => {
    if (r >= R) return sg;
    if (r <= 0) return s0;
    let i = 1;
    while (i < radii.length - 1 && r > (radii[i] as number)) i++;
    const r0 = radii[i - 1] as number;
    const len = (radii[i] as number) - r0;
    const s0i = slopes[i - 1] as number;
    const s1i = slopes[i] as number;
    return s0i + ((s1i - s0i) * (r - r0)) / len;
  };

  const inverse = (w: number): number => {
    if (w <= 0) return w / s0;
    if (w >= ringWorld) return R + (w - ringWorld) / sg;
    let lo = 0;
    let hi = R;
    for (let i = 0; i < 80; i++) {
      const mid = (lo + hi) / 2;
      if (f(mid) < w) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };

  return { plateau: p, shape, f, inverse, slope };
}

export interface WarpCity {
  readonly id: string;
  /** Real km, projected: the warp's center, which need not be the city center. */
  readonly x: number;
  readonly y: number;
  /** This city's own radii; the default shape otherwise. */
  readonly shape?: WarpShape;
  /** Real m per world m inside this city's core; the shared cityCore otherwise. */
  readonly core?: number;
  /**
   * A power curve instead of the three-part profile: 1:core out to coreKm, then a power law that meets the
   * plain scale at ringKm. Oval stretches the rings: long axis `a` along `deg` (counterclockwise from east), short axis `b`.
   */
  readonly power?: { readonly oval?: { readonly a: number; readonly b: number; readonly deg: number } };
}

/** Land added (+) or removed (-) in a band across the map: world km `T`, real km `u0` to `u1` along a line from (ox, oy). */
export interface Slab {
  readonly ox: number;
  readonly oy: number;
  /** Unit direction. */
  readonly dx: number;
  readonly dy: number;
  readonly u0: number;
  readonly u1: number;
  readonly T: number;
}

export interface Warp {
  readonly geoDistance: number;
  readonly profile: CityProfile;
  readonly cities: readonly WarpCity[];
  /** Real km (projected) to world km (same frame, not yet offset to the map corner). */
  readonly toWorld: (x: number, y: number) => PointKm;
  readonly toReal: (x: number, y: number) => PointKm;
}

/** Even slope across a band with short ramps at each end, so the squeeze is spread, not peaked. */
function ease(t: number): number {
  const r = 0.15;
  const c = 1 / (1 - r);
  return t < r ? (c * t * t) / (2 * r) : t < 1 - r ? c * (t - r / 2) : 1 - (c * (1 - t) * (1 - t)) / (2 * r);
}

interface Ring {
  readonly c: WarpCity;
  readonly ringKm: number;
  /** Real km to world km along a radius, and back. */
  readonly f: (r: number) => number;
  readonly inverse: (w: number) => number;
  /** The oval frame: real offset d = A u, with u the offset in units of the ring. */
  readonly a: number;
  readonly b: number;
  readonly cos: number;
  readonly sin: number;
}

/** Warp all cities at once. Rings may overlap: each city's push away from the plain scale is added. */
export function makeWarp(
  geoDistance: number,
  cityCore: number,
  cities: readonly WarpCity[],
  shape: WarpShape = DEFAULT_SHAPE,
  slabs: readonly Slab[] = [],
): Warp {
  const profile = makeProfile(geoDistance, cityCore, shape);
  const sg = 1 / geoDistance;
  const rings: Ring[] = cities.map((c) => {
    const sh = c.shape ?? shape;
    const core = c.core ?? cityCore;
    const oval = c.power?.oval;
    const th = ((oval?.deg ?? 0) * Math.PI) / 180;
    const a = oval?.a ?? 1;
    const b = oval?.b ?? 1;
    if (c.power) {
      const A = sh.coreKm;
      const R = sh.ringKm;
      const k = Math.log((R * sg) / (A / core)) / Math.log(R / A);
      const f = (r: number): number => (r <= A ? r / core : r >= R ? r * sg : (A / core) * (r / A) ** k);
      const inverse = (w: number): number => (w <= A / core ? w * core : w >= R * sg ? w / sg : A * (w / (A / core)) ** (1 / k));
      return { c, ringKm: R, f, inverse, a, b, cos: Math.cos(th), sin: Math.sin(th) };
    }
    const p = c.shape || c.core ? makeProfile(geoDistance, core, sh) : profile;
    return { c, ringKm: sh.ringKm, f: p.f, inverse: p.inverse, a, b, cos: Math.cos(th), sin: Math.sin(th) };
  });

  /** A point's offset from a ring's center in ring units, and that offset's length. */
  const unit = (g: Ring, dx: number, dy: number): { u: number; v: number; q: number } => {
    const u = (dx * g.cos + dy * g.sin) / g.a;
    const v = (-dx * g.sin + dy * g.cos) / g.b;
    return { u, v, q: Math.hypot(u, v) };
  };

  const toWorld = (x: number, y: number): PointKm => {
    let wx = x * sg;
    let wy = y * sg;
    for (const g of rings) {
      const { u, v, q } = unit(g, x - g.c.x, y - g.c.y);
      if (q > 0 && q < g.ringKm) {
        const e = (g.f(q) - q * sg) / q;
        const pu = u * e * g.a;
        const pv = v * e * g.b;
        wx += pu * g.cos - pv * g.sin;
        wy += pu * g.sin + pv * g.cos;
      }
    }
    for (const sl of slabs) {
      const t = Math.min(1, Math.max(0, ((x - sl.ox) * sl.dx + (y - sl.oy) * sl.dy - sl.u0) / (sl.u1 - sl.u0)));
      const m = sl.T * ease(t);
      wx += m * sl.dx;
      wy += m * sl.dy;
    }
    return { x: wx, y: wy };
  };

  const toReal = (X: number, Y: number): PointKm => {
    // A start from the nearest ring (exact for one round ring) and from the bands, then Newton's method.
    let x = X / sg;
    let y = Y / sg;
    let sx = 0;
    let sy = 0;
    for (let k = 0; k < 6 && slabs.length; k++) {
      sx = 0;
      sy = 0;
      for (const sl of slabs) {
        const t = Math.min(1, Math.max(0, ((x - sl.ox) * sl.dx + (y - sl.oy) * sl.dy - sl.u0) / (sl.u1 - sl.u0)));
        const m = sl.T * ease(t);
        sx += m * sl.dx;
        sy += m * sl.dy;
      }
      x = (X - sx) / sg;
      y = (Y - sy) / sg;
    }
    let best = 1;
    for (const g of rings) {
      const wx = X - sx - g.c.x * sg;
      const wy = Y - sy - g.c.y * sg;
      // World offset in ring units has length f(q) (see toWorld), so invert the profile on that length.
      const uw = (wx * g.cos + wy * g.sin) / g.a;
      const vw = (-wx * g.sin + wy * g.cos) / g.b;
      const dw = Math.hypot(uw, vw);
      const k = dw / (g.ringKm * sg);
      if (k < best && dw > 0) {
        best = k;
        const r = g.inverse(dw);
        const pu = (uw / dw) * r * g.a;
        const pv = (vw / dw) * r * g.b;
        x = g.c.x + pu * g.cos - pv * g.sin;
        y = g.c.y + pu * g.sin + pv * g.cos;
      }
    }
    let t = toWorld(x, y);
    let err = Math.hypot(t.x - X, t.y - Y);
    const h = 1e-4;
    for (let it = 0; it < 40 && err > 1e-7; it++) {
      const pa = toWorld(x + h, y);
      const pb = toWorld(x, y + h);
      const j11 = (pa.x - t.x) / h;
      const j21 = (pa.y - t.y) / h;
      const j12 = (pb.x - t.x) / h;
      const j22 = (pb.y - t.y) / h;
      const det = j11 * j22 - j12 * j21;
      const ex = t.x - X;
      const ey = t.y - Y;
      const sx = (j22 * ex - j12 * ey) / det;
      const sy = (j11 * ey - j21 * ex) / det;
      let moved = false;
      for (let step = 1, m = 0; m < 20; m++, step /= 2) {
        const nu = toWorld(x - sx * step, y - sy * step);
        const e = Math.hypot(nu.x - X, nu.y - Y);
        if (e < err) {
          x -= sx * step;
          y -= sy * step;
          t = nu;
          err = e;
          moved = true;
          break;
        }
      }
      if (!moved) break;
    }
    return { x, y };
  };

  return { geoDistance, profile, cities, toWorld, toReal };
}
