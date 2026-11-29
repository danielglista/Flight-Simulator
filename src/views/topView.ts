import { centerlineEnds, centerlineTicks, type ApproachGuide, type CenterlineEnd } from './approach';
import { GUIDE_COLOR } from '../config/palette';
import type { Size } from '../config/display';
import { CENTERLINE_END_PX, CENTERLINE_TICK_PX, CLOUD_BASE_M, CLOUD_SEED, CLOUD_SHADOW_ALPHA, CLOUD_ALPHA_HIGH, CLOUD_SHADOW_SKEW, CLOUD_TILE_M, CLOUD_TILE_PX, DEPTH_FX, RING_LABEL_DEG, RING_MARGIN, RING_MAX_RADIUS, RING_TICK_DEG, TURN_LINE_MAX_S, TURN_LINE_MIN_SPEED, TURN_LINE_TICK_S } from '../config/display';
import { BUG_COLOR, HAZE_COLOR, MARKER_COLOR, RING_COLOR, SEA_COLOR, TURN_LINE_COLOR } from '../config/palette';
import type { ScaleConfig } from '../config/scales';
import type { Sun } from '../config/sun';
import {
  CHUNK_CELLS,
  groundAt,
  heightAt,
  partsOf,
  perPart,
  waterLevelAt,
  worldHeight,
  worldWidth,
  type GridPatch,
  type WorldGrid,
  type WorldPart,
} from '../sim/world/grid';
import { createAirportLayer, type MapFrame, type Visible } from './airportLayer';
import { createRoadLayer } from './roadLayer';
import { createCityLayer } from './cityLayer';
import { createLandmarkLayer } from './landmarkLayer';
import { TERRAIN_BAKE_ROWS } from '../config/map';
import { airportStructures } from '../sim/world/obstacles';
import { clampZoom, metersPerPixel, screenToWorld, worldToScreen, zoomLabel, type Camera, type Point } from './camera';
import { edgeArrow } from './edgeArrow';
import { cloudTile } from './cloudTile';
import { agl, cloudAlpha, hazeAlpha, heightScale, planeSizeTier, shadowAlpha, shadowOffsetPx } from './depth';
import { createPlaneSprites } from './sprite';
import { shadowAlong } from './sunLight';
import { surfaceName } from './surfaceName';
import { drawScaleBar, drawText } from './overlay';
import type { Craft } from '../sim/state';
import { bugCrossing, topBugShown, turnNeeded } from './headingBug';
import { turnTrack } from './turnLine';
import { colorCells, reduce2x } from './terrainColors';
import { routeInfo, routeText, type Route } from './route';


/** What the top view needs to know about the craft. */
export interface SideLink {
  readonly craft: Craft;
  /** The craft has hit the ground: draw the wreck instead of the plane. */
  readonly crashed: boolean;
  /** Heading change in rad/s, clockwise positive: how hard the plane is turning right now. */
  readonly turnRate: number;
}

export interface TopView {
  /** Draws the whole panel. `cursor` is in internal pixels, or null. */
  draw(
    ctx: CanvasRenderingContext2D,
    view: Size,
    camera: Camera,
    cursor: Point | null,
    side: SideLink,
    /** False in free look: shows the banner and an arrow to an off-screen plane. */
    following: boolean,
    /** Heading bug, degrees clockwise from magnetic north. Drawn on the compass ring while following. */
    bugDeg: number,
    /** Where the light comes from (E8): shadows and lit faces. */
    sun: Sun,
    /** Approach guidance (C5): the runway center line is drawn out from the threshold. */
    guide?: ApproachGuide | null,
    /** The leg being flown (E3): a line between the two airports, and how far there is to go. */
    route?: Route | null,
    /** The runway end picked on the HSI: its center line is always drawn. */
    selected?: CenterlineEnd | null,
    /** Magnetic variation here, degrees: the ring, bug and route bearing read magnetic. */
    variationDeg?: number,
    /** Returns true when building tiles are still stand-ins or out of date and another frame would finish them. */
  ): boolean;
  /** Builds every loaded chunk, airport patch and sprite frame now, so none is built mid-flight. */
  warm(sun: Sun): void;
  /** How many terrain canvases and building tiles are held, for the debug panel. */
  cached(): { readonly terrain: number; readonly tiles: number };
}

/** A block of cells being colored a few rows at a time, and the canvases made of it once whole. */
interface Picture {
  readonly grid: WorldGrid;
  readonly col0: number;
  readonly row0: number;
  readonly width: number;
  readonly height: number;
  /** Full size first, then each half the one before. */
  readonly tiers: Uint8ClampedArray[];
  readonly canvases: HTMLCanvasElement[];
  /** Rows colored so far. */
  done: number;
}

const picture = (grid: WorldGrid, col0: number, row0: number, width: number, height: number): Picture => ({ grid, col0, row0, width, height, tiers: [new Uint8ClampedArray(width * height * 4)], canvases: [], done: 0 });

function toCanvas(data: Uint8ClampedArray, width: number, height: number = width): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not supported');
  ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
  return canvas;
}

export function createTopView(grid: WorldGrid, scale: ScaleConfig): TopView {
  const chunkWorld = CHUNK_CELLS * grid.cellSize;
  const nx = Math.ceil(grid.cols / CHUNK_CELLS);
  const ny = Math.ceil(grid.rows / CHUNK_CELLS);

  // One picture per loaded chunk, and per fine patch (E3): patches are drawn over the base chunks when zoomed in
  // enough to show the difference. Both go when their region does.
  const chunks = new Map<string, { readonly cx: number; readonly cy: number; readonly picture: Picture }>();
  const patches = new Map<GridPatch, Picture>();
  let seenParts: readonly WorldPart[] | null = null;
  let seenPatches: readonly GridPatch[] | undefined;

  function sync(): void {
    if (partsOf(grid) === seenParts && grid.patches === seenPatches) return;
    seenParts = partsOf(grid);
    seenPatches = grid.patches;
    const wanted = new Map<string, readonly [number, number]>();
    if (grid.store) for (const r of grid.store.parts) wanted.set(r.id, [r.cx, r.cy]);
    else for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) wanted.set(`${cx},${cy}`, [cx, cy]);
    for (const id of chunks.keys()) if (!wanted.has(id)) chunks.delete(id);
    for (const [id, [cx, cy]] of wanted) {
      if (!chunks.has(id)) chunks.set(id, { cx, cy, picture: picture(grid, cx * CHUNK_CELLS, cy * CHUNK_CELLS, CHUNK_CELLS, CHUNK_CELLS) });
    }
    for (const p of patches.keys()) if (!grid.patches?.includes(p)) patches.delete(p);
    for (const p of grid.patches ?? []) if (!patches.has(p)) patches.set(p, picture(p.grid, 0, 0, p.grid.cols, p.grid.rows));
  }

  /** Colors up to `rows` more rows, from the south up. */
  function paint(p: Picture, rows: number): void {
    const n = Math.min(rows, p.height - p.done);
    const strip = colorCells(p.grid, scale, p.col0, p.row0 + p.done, p.width, n);
    p.tiers[0]?.set(strip, (p.height - p.done - n) * p.width * 4);
    p.done += n;
  }

  const unpainted = (): Picture | undefined => [...[...chunks.values()].map((c) => c.picture), ...patches.values()].find((p) => p.done < p.height);

  /** The canvas of one tier (0: 1 px per cell, 1: 2 cells per px, 2: 4 cells per px), or null until colored. */
  function canvasOf(p: Picture, tier: number): HTMLCanvasElement | null {
    if (p.done < p.height) return null;
    let canvas = p.canvases[tier];
    if (!canvas) {
      while (p.tiers.length <= tier) p.tiers.push(reduce2x(p.tiers[p.tiers.length - 1] as Uint8ClampedArray, p.width / 2 ** (p.tiers.length - 1)));
      p.canvases[tier] = canvas = toCanvas(p.tiers[tier] as Uint8ClampedArray, p.width / 2 ** tier, p.height / 2 ** tier);
    }
    return canvas;
  }

  const airportLayer = createAirportLayer(grid.airports);
  const roadLayer = createRoadLayer(() => partsOf(grid));
  const cityLayer = createCityLayer(() => partsOf(grid));
  const groundOf = (x: number, y: number): number => heightAt(grid, scale, x, y);
  const landmarksOf = perPart((part) => createLandmarkLayer(part.landmarks ?? [], groundOf));
  // Airport buildings stand on the pavement, so they are drawn after the airports (E7.9).
  const structureLayer = createLandmarkLayer(airportStructures(grid), groundOf);
  const sprites = createPlaneSprites();
  /** Current plane size step; kept between frames for the hysteresis. */
  let planeTier = 0;

  /** Frame-space area that can show after rotating about the view center: its bounding circle's square. */
  function visibleArea(view: Size): Visible {
    const r = Math.hypot(view.width, view.height) / 2;
    return { left: view.width / 2 - r, top: view.height / 2 - r, right: view.width / 2 + r, bottom: view.height / 2 + r };
  }

  /** Draws the map as if north were up (`flat` has rotation 0); the caller has rotated the canvas. */
  function drawTerrain(ctx: CanvasRenderingContext2D, view: Size, flat: Camera, area: Visible): MapFrame {
    const camera = flat;
    const mpp = metersPerPixel(camera.zoom);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = `rgb(${SEA_COLOR.join(',')})`;
    ctx.fillRect(area.left, area.top, area.right - area.left, area.bottom - area.top);

    // Round the map origin once; chunks sit at whole-pixel offsets from it.
    const nw = worldToScreen(camera, view, 0, ny * chunkWorld);
    const ox = Math.round(nw.x);
    const oy = Math.round(nw.y);
    const chunkPx = chunkWorld / mpp;
    const tier = mpp >= 40 ? 2 : mpp >= 20 ? 1 : 0;
    // What is not loaded, or not yet colored, shows as the sea behind it.
    for (const { cx, cy, picture } of chunks.values()) {
      const dx = ox + cx * chunkPx;
      const dy = oy + (ny - 1 - cy) * chunkPx;
      if (dx >= area.right || dy >= area.bottom || dx + chunkPx <= area.left || dy + chunkPx <= area.top) continue;
      const canvas = canvasOf(picture, tier);
      if (canvas) ctx.drawImage(canvas, dx, dy, chunkPx, chunkPx);
    }
    for (const p of tier === 0 ? (grid.patches ?? []) : []) {
      const left = Math.round(ox + p.x / mpp);
      const right = Math.round(ox + (p.x + p.grid.cols * p.grid.cellSize) / mpp);
      const top = Math.round(oy + (ny * chunkWorld - p.y - p.grid.rows * p.grid.cellSize) / mpp);
      const bottom = Math.round(oy + (ny * chunkWorld - p.y) / mpp);
      if (left >= area.right || top >= area.bottom || right <= area.left || bottom <= area.top) continue;
      const colored = patches.get(p);
      const canvas = colored && canvasOf(colored, 0);
      if (canvas) ctx.drawImage(canvas, left, top, right - left, bottom - top);
    }
    return { ox, oy, mpp, mapHeight: ny * chunkWorld };
  }

  /** One cloud tile as a canvas: white where cloud, with the tile's alpha; `black` makes the shadow version. */
  const cloudCanvases = new Map<boolean, HTMLCanvasElement>();
  function cloudCanvas(black: boolean): HTMLCanvasElement {
    let c = cloudCanvases.get(black);
    if (!c) {
      const alpha = cloudTile(CLOUD_TILE_PX, CLOUD_SEED);
      const rgba = new Uint8ClampedArray(CLOUD_TILE_PX * CLOUD_TILE_PX * 4);
      for (let i = 0; i < alpha.length; i++) {
        const v = black ? 0 : 255;
        rgba[i * 4] = v;
        rgba[i * 4 + 1] = v;
        rgba[i * 4 + 2] = v;
        rgba[i * 4 + 3] = alpha[i] as number;
      }
      c = toCanvas(rgba, CLOUD_TILE_PX);
      cloudCanvases.set(black, c);
    }
    return c;
  }

  /**
   * Tiles the cloud canvas over frame-space `area`, anchored to the world so it stays put as the camera moves.
   * `shift` moves the whole layer (frame pixels); tile edges are rounded so tiles meet with no gaps.
   */
  function tileClouds(ctx: CanvasRenderingContext2D, frame: MapFrame, area: Visible, canvas: HTMLCanvasElement, shift: Point): void {
    const tilePx = CLOUD_TILE_M / frame.mpp;
    const x0 = frame.ox + shift.x;
    const y0 = frame.oy + frame.mapHeight / frame.mpp + shift.y; // world y = 0 line; tiles grow north (up) from it
    const first = (edge: number, origin: number) => Math.floor((edge - origin) / tilePx);
    const i0 = first(area.left, x0);
    const i1 = first(area.right, x0);
    const j0 = Math.floor((y0 - area.bottom) / tilePx);
    const j1 = Math.floor((y0 - area.top) / tilePx);
    for (let j = j0; j <= j1; j++) {
      const top = Math.round(y0 - (j + 1) * tilePx);
      const bottom = Math.round(y0 - j * tilePx);
      for (let i = i0; i <= i1; i++) {
        const left = Math.round(x0 + i * tilePx);
        ctx.drawImage(canvas, left, top, Math.round(x0 + (i + 1) * tilePx) - left, bottom - top);
      }
    }
  }

  /**
   * Cloud shadows on the ground (scale 1, shifted away from the sun) and the clouds themselves, which are scaled about the view
   * center by their height so they slide past the ground as you climb. Both fade with the plane's altitude (cloudAlpha).
   */
  function drawClouds(ctx: CanvasRenderingContext2D, view: Size, frame: MapFrame, area: Visible, z: number, sun: Sun): void {
    const strength = cloudAlpha(z);
    const shadowPx = (CLOUD_BASE_M * CLOUD_SHADOW_SKEW) / frame.mpp;
    ctx.globalAlpha = CLOUD_SHADOW_ALPHA * (strength / CLOUD_ALPHA_HIGH) * sun.strength;
    const [east, north] = shadowAlong(sun, shadowPx);
    tileClouds(ctx, frame, area, cloudCanvas(true), { x: east, y: -north });

    const s = heightScale(CLOUD_BASE_M, z);
    const cx = view.width / 2;
    const cy = view.height / 2;
    const shown: Visible = {
      left: cx + (area.left - cx) / s,
      right: cx + (area.right - cx) / s,
      top: cy + (area.top - cy) / s,
      bottom: cy + (area.bottom - cy) / s,
    };
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    ctx.translate(-cx, -cy);
    ctx.globalAlpha = strength;
    tileClouds(ctx, frame, shown, cloudCanvas(false), { x: 0, y: 0 });
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  function drawOverlays(ctx: CanvasRenderingContext2D, view: Size, camera: Camera, cursor: Point | null): void {
    const mpp = metersPerPixel(camera.zoom);

    // North marker, top right: the arrow points to north, wherever the map is turned.
    const rot = camera.rotation ?? 0;
    const mx = view.width - 30;
    const my = 44;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(-rot);
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(-6, 0);
    ctx.lineTo(6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    drawText(ctx, 'N', mx - Math.sin(rot) * 26, my - Math.cos(rot) * 26 + 4, 'center');

    drawScaleBar(ctx, mpp, 8, view.height - 28);
    drawText(ctx, zoomLabel(camera.zoom), 8, view.height - 48);

    // Readout: what is under the cursor (or the view center).
    const p = cursor ? screenToWorld(camera, view, cursor.x, cursor.y) : { x: camera.x, y: camera.y };
    const real = heightAt(grid, scale, p.x, p.y) * scale.altitude;
    const inMap = p.x >= 0 && p.y >= 0 && p.x < worldWidth(grid) && p.y < worldHeight(grid);
    const bed = groundAt(grid, scale, p.x, p.y);
    const level = waterLevelAt(grid, scale, p.x, p.y);
    const name = surfaceName(grid, p.x, p.y);
    const what =
      level > bed ? `water ${Math.round((level - bed) * scale.altitude)} m deep over ${name}` : name;
    const text = inMap
      ? `x ${Math.round(p.x)} y ${Math.round(p.y)} ${what} ${Math.round(real)} m real / ${Math.round(real / scale.altitude)} m world`
      : `x ${Math.round(p.x)} y ${Math.round(p.y)} outside map`;
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, view.height - 16, view.width, 16);
    drawText(ctx, text, 5, view.height - 4);
  }

  /** Radius of the compass ring, pixels. The turn line is this long too. */
  function ringRadius(view: Size): number {
    return Math.max(30, Math.min(view.height / 2 - RING_MARGIN, RING_MAX_RADIUS));
  }

  /** The plane's pixel, floored to a whole pixel so the sprite does not shimmer. */
  function planePixel(view: Size, camera: Camera, craft: Craft): Point {
    const home = worldToScreen(camera, view, craft.x, craft.y);
    return { x: Math.floor(home.x) + 0.5, y: Math.floor(home.y) + 0.5 };
  }

  /** The runway center line, from far out on the approach to the far end, dashed with distance ticks, even where the runway itself is off screen. */
  function drawCenterline(ctx: CanvasRenderingContext2D, view: Size, camera: Camera, g: CenterlineEnd): void {
    const { from, to } = centerlineEnds(g);
    const a = worldToScreen(camera, view, from.x, from.y);
    const b = worldToScreen(camera, view, to.x, to.y);
    ctx.strokeStyle = GUIDE_COLOR;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.setLineDash([]);
    // Ticks cross the line; the outermost is a long bar, the point to be lined up by.
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    ctx.beginPath();
    for (const tick of centerlineTicks(g)) {
      const p = worldToScreen(camera, view, tick.x, tick.y);
      const half = tick.end ? CENTERLINE_END_PX : CENTERLINE_TICK_PX;
      ctx.moveTo(p.x - nx * half, p.y - ny * half);
      ctx.lineTo(p.x + nx * half, p.y + ny * half);
    }
    ctx.stroke();
  }

  /**
   * Dashed line from the plane along the path it will fly at its current speed and turn rate,
   * with a tick every few seconds. Straight when level, curving into the turn when banked.
   */
  function drawTurnLine(ctx: CanvasRenderingContext2D, view: Size, camera: Camera, side: SideLink, home: Point, bugDeg: number | null): void {
    const SAMPLES_PER_TICK = 4;
    // Start exactly at the plane's drawn pixel, so the line never disagrees with the sprite.
    const raw = worldToScreen(camera, view, side.craft.x, side.craft.y);
    // The line is as long on screen as the compass ring is wide, at any zoom: pick the flight time that covers that many pixels.
    const probe = worldToScreen(camera, view, side.craft.x + 100, side.craft.y);
    const pxPerM = Math.hypot(probe.x - raw.x, probe.y - raw.y) / 100;
    const seconds = Math.min(TURN_LINE_MAX_S, ringRadius(view) / Math.max(1e-6, pxPerM * side.craft.speed));
    const track = turnTrack(side.craft, side.turnRate, seconds, TURN_LINE_TICK_S / SAMPLES_PER_TICK);
    const shown = track.map((q) => {
      const s = worldToScreen(camera, view, q.x, q.y);
      return { x: s.x - raw.x + home.x, y: s.y - raw.y + home.y };
    });
    ctx.strokeStyle = TURN_LINE_COLOR;
    ctx.fillStyle = TURN_LINE_COLOR;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    shown.forEach((q, i) => (i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y)));
    ctx.stroke();
    ctx.setLineDash([]);
    for (let i = SAMPLES_PER_TICK; i < shown.length; i += SAMPLES_PER_TICK) {
      const q = shown[i];
      if (q) ctx.fillRect(Math.round(q.x) - 1, Math.round(q.y) - 1, 3, 3);
    }
    // Where the line reaches the bug: a short bar across the line.
    const cross = bugDeg === null ? null : bugCrossing(track.map((q) => q.heading), bugDeg);
    const a = cross && shown[cross.index];
    const b = cross && shown[cross.index + 1];
    if (cross && a && b) {
      const x = a.x + (b.x - a.x) * cross.t;
      const y = a.y + (b.y - a.y) * cross.t;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = (-(b.y - a.y) / len) * 7;
      const ny = ((b.x - a.x) / len) * 7;
      ctx.strokeStyle = BUG_COLOR;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - nx, y - ny);
      ctx.lineTo(x + nx, y + ny);
      ctx.stroke();
    }
  }

  /**
   * Compass ring around the plane. It turns with the map (heading up). The bug sits on it with a faint line from the plane,
   * and a text line gives the bug and the turn needed.
   */
  function drawRing(ctx: CanvasRenderingContext2D, view: Size, rotation: number, craft: Craft, home: Point, bugDeg: number, variationDeg: number): void {
    const r = ringRadius(view);
    // Screen position of a compass heading, at distance d from the plane.
    const at = (deg: number, d: number): Point => {
      const a = ((deg - variationDeg) * Math.PI) / 180 - rotation;
      return { x: home.x + Math.sin(a) * d, y: home.y - Math.cos(a) * d };
    };
    ctx.strokeStyle = RING_COLOR;
    ctx.fillStyle = RING_COLOR;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(home.x, home.y, r, 0, Math.PI * 2);
    ctx.stroke();
    for (let deg = 0; deg < 360; deg += RING_TICK_DEG) {
      const long = deg % RING_LABEL_DEG === 0;
      const a = at(deg, r);
      const b = at(deg, r - (long ? 8 : 4));
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      if (long) {
        const p = at(deg, r + 11);
        drawText(ctx, String(deg).padStart(3, '0'), p.x, p.y + 4, 'center');
      }
    }
    // Bug: a faint line from the plane and a filled marker on the ring.
    const tip = at(bugDeg, r);
    const inner = at(bugDeg, r - 12);
    ctx.strokeStyle = BUG_COLOR;
    ctx.fillStyle = BUG_COLOR;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.moveTo(home.x, home.y);
    ctx.lineTo(tip.x, tip.y);
    ctx.stroke();
    ctx.globalAlpha = 1;
    const left = at(bugDeg - 4, r + 3);
    const right = at(bugDeg + 4, r + 3);
    ctx.beginPath();
    ctx.moveTo(inner.x, inner.y);
    ctx.lineTo(left.x, left.y);
    ctx.lineTo(right.x, right.y);
    ctx.closePath();
    ctx.fill();
    const need = Math.round(turnNeeded((craft.heading * 180) / Math.PI + variationDeg, bugDeg));
    const label = need === 0 ? 'ON' : `${need < 0 ? 'L' : 'R'} ${Math.abs(need)}`;
    drawText(ctx, `BUG ${String(Math.round(bugDeg) % 360).padStart(3, '0')}  ${label}`, view.width / 2, 16, 'center');
  }

  /** Yellow arrow at the panel edge pointing at a plane that is off screen. */
  function drawEdgeArrow(ctx: CanvasRenderingContext2D, view: Size, plane: Point): void {
    const arrow = edgeArrow(view, plane);
    if (!arrow) return;
    ctx.save();
    ctx.translate(arrow.x, arrow.y);
    ctx.rotate(arrow.angle);
    ctx.fillStyle = MARKER_COLOR;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-7, -8);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-7, 8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  return {
    draw(ctx, view, camera, cursor, side, following, bugDeg, sun, guide = null, route = null, selected = null, variationDeg = 0) {
      // Terrain and airports are drawn north-up, then turned about the view center so the
      // camera's heading points up.
      const rotation = camera.rotation ?? 0;
      const area = visibleArea(view);
      ctx.save();
      ctx.translate(view.width / 2, view.height / 2);
      ctx.rotate(-rotation);
      ctx.translate(-view.width / 2, -view.height / 2);
      sync();
      const next = unpainted();
      if (next) paint(next, TERRAIN_BAKE_ROWS);
      const frame = drawTerrain(ctx, view, { x: camera.x, y: camera.y, zoom: camera.zoom }, area);
      roadLayer.draw(ctx, frame, sun);
      const stale = cityLayer.draw(ctx, frame, area, sun);
      for (const part of partsOf(grid)) landmarksOf(part).draw(ctx, frame, area, sun);
      // Haze: a pale veil over the terrain and roads, so airports stay crisp.
      const haze = DEPTH_FX.haze ? hazeAlpha(side.craft.z) : 0;
      if (haze > 0) {
        ctx.globalAlpha = haze;
        ctx.fillStyle = `rgb(${HAZE_COLOR.join(',')})`;
        ctx.fillRect(area.left, area.top, area.right - area.left, area.bottom - area.top);
        ctx.globalAlpha = 1;
      }
      airportLayer.draw(ctx, { ...frame, rotation }, clampZoom(camera.zoom), area);
      structureLayer.draw(ctx, frame, area, sun);
      if (DEPTH_FX.clouds) drawClouds(ctx, view, frame, area, side.craft.z, sun);
      ctx.restore();
      const plane = planePixel(view, camera, side.craft);
      const showBug = topBugShown(following, side.crashed, side.craft.onGround);
      if (route) drawText(ctx, routeText(route.toIdent, routeInfo(side.craft, route, scale.geoDistance, variationDeg)), 5, 30);
      if (selected) drawCenterline(ctx, view, camera, selected);
      // The approach's own line too, unless it is the picked one already drawn.
      const drawn = guide && selected && guide.threshold.x === selected.threshold.x && guide.threshold.y === selected.threshold.y;
      if (guide && !drawn) drawCenterline(ctx, view, camera, guide);
      if (showBug) drawRing(ctx, view, camera.rotation ?? 0, side.craft, plane, bugDeg, variationDeg);
      const spriteHeading = side.craft.heading - rotation;
      if (!side.crashed && DEPTH_FX.shadow) {
        const height = agl(side.craft.z, heightAt(grid, scale, side.craft.x, side.craft.y));
        const off = shadowOffsetPx(height, rotation, sun);
        sprites.drawTopShadow(ctx, spriteHeading, plane.x, plane.y, off.x, off.y, shadowAlpha(height));
      }
      if (!side.crashed && !(side.craft.onGround && side.craft.speed < TURN_LINE_MIN_SPEED)) drawTurnLine(ctx, view, camera, side, plane, showBug ? bugDeg - variationDeg : null);
      if (side.crashed) sprites.drawWreck(ctx, plane.x, plane.y);
      else {
        planeTier = DEPTH_FX.planeSize ? planeSizeTier(side.craft.z, planeTier) : 0;
        sprites.drawTop(ctx, spriteHeading, plane.x, plane.y, planeTier);
        // A bridge deck over the plane is drawn again on top of it.
        ctx.save();
        ctx.translate(view.width / 2, view.height / 2);
        ctx.rotate(-rotation);
        ctx.translate(-view.width / 2, -view.height / 2);
        for (const part of partsOf(grid)) landmarksOf(part).drawOverhead(ctx, frame, side.craft, sun);
        ctx.restore();
      }
      drawOverlays(ctx, view, camera, cursor);
      if (!following) {
        drawText(ctx, 'FREE LOOK - C to follow', view.width / 2, 16, 'center');
        drawEdgeArrow(ctx, view, plane);
      }
      return stale || unpainted() !== undefined;
    },
    warm(sun) {
      sync();
      for (let p = unpainted(); p; p = unpainted()) paint(p, p.height);
      for (const { picture } of chunks.values()) for (let t = 0; t < 3; t++) canvasOf(picture, t);
      for (const p of patches.values()) canvasOf(p, 0);
      airportLayer.warm();
      cityLayer.warm(sun);
      sprites.warm();
      cloudCanvas(false);
      cloudCanvas(true);
    },
    cached: () => ({
      terrain: [...[...chunks.values()].map((c) => c.picture), ...patches.values()].reduce((n, p) => n + p.canvases.filter(Boolean).length, 0),
      tiles: cityLayer.size(),
    }),
  };
}
