// Strategic view: the world drawn on two canvases. The lower one
// holds the sheet and everything that stands still, the upper one what moves.
import { FIND_COLOR, LEFT, WIDTH, borders, center, distance, findLand, hash, hexAt, isWater, key, nearX, parse } from "./world.js";
import { UNITS, visible } from "./rules.js";
import { CITY_COLOR, shapeOf } from "./city.js";
import { TRADE_ACTIVE_MS, cityRoutes, movers, tradeRoutes } from "./motion.js";
import { ART, INK, PALETTE as P, alpha, hexPath, mix, spritePx } from "./strategic/ink.js";
import { mapStyle } from "./strategic/map-style.js";
import { knownFrame } from "./map-overview.js";
import { Sheet } from "./strategic/sheet.js";
import { Camera, gestures } from "./strategic/camera.js";
import { road, territories, unwrap } from "./strategic/realm.js";
import { CITY, citySprite } from "./strategic/city-state.js";
import { PLATE, SHIP, TOKEN, TOWN, improvementSprite, shipSprite, tokenSprite, townSprite, townStep } from "./strategic/symbols.js";

const REVEAL_MS = 900;
const TAU = Math.PI * 2;
const TILE = hexPath(1), RING = hexPath(0.93, 0.06);
const ROAD_PARTS = ["land", "sea"], SOLID = [];
const POLE = new Path2D("M0 0V-0.98"), CLOTH = new Path2D("M0 -0.98Q.2 -1.1 .36 -.98T.7 -.98L.56 -.77 .7 -.56Q.52 -.46 .36 -.56T0 -.54z");
const BARS = new Path2D();
for (let i = -3; i < 4; i++) {
  BARS.moveTo(i * 0.36 - 1, 1);
  BARS.lineTo(i * 0.36 + 1, -1);
}
const plaques = new WeakMap();
const same = (a, b) => a === b || (!!a && !!b && a.q === b.q && a.r === b.r);

export function createView(container, world, handlers) {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let style = mapStyle({ id: "today" });
  const root = document.createElement("div");
  root.style.cssText = "position:absolute;inset:0;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;background:" + style.table;
  const [ground, over] = [0, 1].map(() => {
    const c = document.createElement("canvas");
    c.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";
    root.append(c);
    return c;
  });
  container.append(root);
  const g = ground.getContext("2d", { alpha: false }), o = over.getContext("2d");
  const camera = new Camera(world.start, () => still.matches);
  const sheet = new Sheet(world);

  let state = null, running = false, dpr = 1;
  let selection = {}, hover = null, hoverMover = null, pointer = null;
  let lands = [], areas = [], cities = [], roads = [], ties = [], plans = [], building = [], preview = null, reach = null;
  let pieces = [], gates = [];
  let landMark = "", roadMark = "", charted = null, owners = new Map();
  const revealed = new Map(), nudges = new Map();
  let drawn = [];
  let groundStale = true, overStale = true;
  let frame = 0, timer = 0, last = 0;

  // Placement ---------------------------------------------------------------
  let scale = 1, ox = 0, oy = 0; // device pixels per plane unit, and the plane origin on screen
  function aim() {
    scale = camera.scale * dpr;
    ox = Math.round(ground.width / 2 - camera.x * scale);
    oy = Math.round(ground.height / 2 - camera.y * scale);
  }
  const css = () => camera.scale;
  const inSight = (x, y, reach) => Math.abs(nearX(x, camera.x) - camera.x) <= camera.span / 2 + reach && Math.abs(y - camera.y) <= camera.height / css() / 2 + reach;
  /** Runs draw at every copy of x that shows, with the context moved to that copy. */
  function copies(ctx, x0, x1, draw) {
    const left = camera.x - camera.span / 2, right = camera.x + camera.span / 2;
    for (let n = Math.ceil((left - x1) / WIDTH); n * WIDTH + x0 <= right; n++) {
      ctx.setTransform(scale, 0, 0, scale, ox + n * WIDTH * scale, oy);
      draw();
    }
  }
  const spot = (ctx, x, y, reach, draw) =>
    copies(ctx, x - reach, x + reach, () => {
      ctx.translate(x, y);
      draw();
    });
  const picture = (ctx, img, box, k) =>
    ctx.drawImage(img, (box[0] * k) / ART, (box[1] * k) / ART, ((box[2] - box[0]) * k) / ART, ((box[3] - box[1]) * k) / ART);
  /** Sprite resolution from actual on-screen device-pixel footprint, decoupled from held terrain LOD. */
  const grain = (k) => spritePx((scale * k) / ART);
  const line = (ctx, path, color, width, least = 0) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(width, (least * dpr) / scale);
    ctx.stroke(path);
  };

  // Ground ------------------------------------------------------------------
  const townScale = () => Math.max(0.98, style.size.town / (1.5 * css()));
  const plateScale = () => Math.max(1, style.size.plate / css());

  function drawGround(moving, zooming) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = style.table;
    g.fillRect(0, 0, ground.width, ground.height);
    const pending = sheet.draw(g, { scale, ox, oy, dpr, moving, zooming, width: ground.width, height: ground.height });
    if (!state) return pending;
    g.lineCap = g.lineJoin = "round";
    for (const t of lands)
      copies(g, t.x - 7, t.x + 7, () => style.border(g, line, t, css()));
    // Researched land is only pencilled in until a town stands on it.
    for (const a of areas)
      copies(g, a.x - 7, a.x + 7, () => {
        g.fillStyle = style.find.fill;
        g.fill(a.area);
        g.setLineDash([0.34, 0.2]);
        line(g, a.edge, ...style.find.edge);
        line(g, a.edge, ...style.find.rim);
        g.setLineDash([]);
      });
    for (const r of roads)
      copies(g, r.x0 - 1, r.x1 + 1, () => {
        for (const part of ROAD_PARTS)
          for (const [color, width, least, dash] of style.roads[part]) {
            g.setLineDash(dash || SOLID);
            line(g, r[part], color, width, least);
          }
        g.setLineDash(SOLID);
      });
    // The way to a city state is laid in white stone, and nothing runs along it.
    for (const r of ties)
      copies(g, r.x0 - 1, r.x1 + 1, () => {
        for (const [part, dash] of [[r.land, []], [r.sea, [0.16, 0.12]]]) {
          g.setLineDash(dash);
          line(g, part, CITY_COLOR, 0.13, 3);
          line(g, part, "#f7f4ee", 0.07, 1.5);
        }
        g.setLineDash([]);
      });
    const ps = plateScale(), ts = townScale(), cs = 0.86 * ts; // a city state stays smaller than a grown town
    const halfHeight = camera.height / css() / 2;
    for (const p of pieces) {
      const k = p.box === PLATE ? ps : p.box === TOWN ? ts : cs;
      if (Math.abs(p.y - camera.y) > halfHeight + 1.7 * k) continue;
      const r = p.box === PLATE ? 1 : (p.box === TOWN ? 1.6 : 1.7) * k;
      spot(g, p.x, p.y, r, () => picture(g, p.sprite(grain(k), style.plate), p.box, k));
    }
    return pending;
  }

  // Overlay -----------------------------------------------------------------
  function drawReveal(now) {
    for (const [k, at] of revealed) {
      const t = (now - at) / REVEAL_MS;
      if (t >= 1) {
        revealed.delete(k);
        continue;
      }
      const [q, r] = parse(k), c = center(q, r), left = 1 - Math.max(0, t) ** 2;
      spot(o, c.x, c.y, 1.2, () => {
        const s = 0.55 + 0.45 * left, { path, fill, line: rim } = style.reveal;
        o.scale(s * 1.02, s * 1.02);
        o.globalAlpha = left;
        o.fillStyle = fill;
        o.fill(path);
        line(o, path, rim, 0.04 * Math.min(1, Math.max(0, t) * 5));
        o.globalAlpha = 1;
      });
    }
  }

  function drawShimmer(now) {
    if (css() < 18) return;
    const top = camera.y - camera.height / css() / 2, bottom = camera.y + camera.height / css() / 2;
    o.lineCap = "round";
    for (let r = Math.floor(top / 1.5); r <= bottom / 1.5 + 1; r++)
      for (let q = Math.floor((camera.x - camera.span / 2) / 1.7321 - r / 2) - 1; q <= (camera.x + camera.span / 2) / 1.7321 - r / 2 + 1; q++) {
        const t = world.tiles.get(key(q, r));
        if (!t || !isWater(t) || t.terrain === "ice" || !sheet.seen.has(t.key)) continue;
        const beat = now / 3400 + hash(t.q, t.r, 300) * 7, turn = Math.floor(beat), glow = Math.sin((beat - turn) * Math.PI);
        if (hash(t.q, t.r, turn) > 0.4 || glow < 0.08) continue;
        const c = center(q, r), x = c.x + (hash(t.q, turn, 301) - 0.5) * 1.1 + (beat - turn) * 0.12, y = c.y + (hash(t.r, turn, 302) - 0.5) * 1.1;
        o.setTransform(scale, 0, 0, scale, ox + x * scale, oy + y * scale);
        o.beginPath();
        o.moveTo(-0.2, 0.02);
        o.quadraticCurveTo(-0.1, -0.06, 0, 0);
        o.quadraticCurveTo(0.1, 0.05, 0.2, -0.01);
        o.moveTo(-0.08, 0.09);
        o.quadraticCurveTo(0.02, 0.03, 0.12, 0.08);
        o.strokeStyle = `rgba(232,252,246,${0.75 * glow})`;
        o.lineWidth = 0.026;
        o.stroke();
      }
  }

  const disc = (x, y, r, fill, rim, width) => {
    o.beginPath();
    o.arc(x, y, r, 0, TAU);
    if (fill) {
      o.fillStyle = fill;
      o.fill();
    }
    if (rim) {
      o.strokeStyle = rim;
      o.lineWidth = width;
      o.stroke();
    }
  };
  function flag(x, y, color, k) {
    spot(o, x, y, 1, () => {
      o.scale(k, k);
      const { edge, flag: rim } = style.path;
      o.fillStyle = alpha(edge, 0.3);
      o.beginPath();
      o.ellipse(0.06, 0.02, 0.2, 0.08, 0, 0, TAU);
      o.fill();
      line(o, POLE, edge, 0.1);
      line(o, POLE, rim, 0.045);
      line(o, CLOTH, edge, 0.07);
      o.fillStyle = color;
      o.fill(CLOTH);
    });
  }

  function drawPlans() {
    const { edge, plan } = style.path;
    for (const a of areas) flag(a.x, a.y + 0.3, FIND_COLOR, Math.max(0.85, 14 / css()));
    for (const p of plans) {
      copies(o, p.x0 - 1, p.x1 + 1, () => {
        o.setLineDash([0.001, 0.24]);
        line(o, p.path, alpha(edge, 0.55), 0.13, 3.2);
        line(o, p.path, mix(p.color, plan, 0.45), 0.08, 2);
        o.setLineDash([]);
      });
      if (p.founding) {
        spot(o, p.end.x, p.end.y, 1.5, () => {
          o.fillStyle = alpha(p.color, 0.16);
          o.fill(RING);
          o.setLineDash([0.2, 0.13]);
          line(o, RING, alpha(edge, 0.7), 0.12, 3);
          line(o, RING, p.color, 0.075, 2);
          o.setLineDash([]);
          o.globalAlpha = 0.6;
          const k = Math.max(0.82, 22 / (1.5 * css()));
          picture(o, townSprite(0, p.color, grain(k)), TOWN, k);
          o.globalAlpha = 1;
        });
      } else flag(p.end.x, p.end.y, p.color, Math.max(0.6, 11 / css()));
    }
  }

  function drawTargets() {
    const { sites, bad } = selection, theme = style.sites;
    if (reach)
      copies(o, LEFT - 1, LEFT + WIDTH + 1, () => {
        if (reach.few) {
          o.fillStyle = theme.range;
          o.fill(reach.path);
          line(o, reach.path, theme.rangeEdge, 0.07, 2);
        }
        line(o, reach.path, reach.few ? theme.close : theme.far, 0.03, 1);
      });
    for (const s of sites || []) {
      const c = center(s.q, s.r), k = Math.max(1, 15 / css());
      spot(o, c.x, c.y, 1.5, () => {
        o.fillStyle = theme.halo;
        o.fill(RING);
        line(o, RING, theme.edge, 0.13, 3);
        line(o, RING, theme.accent, 0.075, 2);
        o.scale(k, k);
        let shapes = plaques.get(theme);
        if (!shapes) plaques.set(theme, (shapes = []));
        const plaque = (shapes[s.stars] ??= theme.shape(0.27 + s.stars * 0.17));
        line(o, plaque, theme.edge, 0.1);
        o.fillStyle = theme.plaque;
        o.fill(plaque);
        line(o, plaque, theme.accent, 0.035);
        for (let i = 0; i < s.stars; i++) {
          o.save();
          o.translate((i - (s.stars - 1) / 2) * 0.34, 0.01);
          o.scale(0.165, 0.165);
          o.fillStyle = theme.stars;
          o.fill(STAR);
          o.restore();
        }
      });
    }
    if (bad) {
      const c = center(bad.q, bad.r);
      spot(o, c.x, c.y, 1.2, () => {
        o.save();
        o.clip(TILE);
        o.fillStyle = theme.wrong;
        o.fill(TILE);
        line(o, BARS, theme.hatch, 0.07);
        o.restore();
        line(o, RING, theme.edge, 0.13, 3);
        line(o, RING, theme.alert, 0.08, 2);
      });
    }
  }

  function drawPreview() {
    if (!preview) return;
    const mover = drawn.find((d) => d.m.id === selection.moverId)?.m;
    const { pts, path } = preview, color = mover?.color || P.terracotta, moves = UNITS[mover?.type]?.moves || 1;
    const { edge, light, font, text } = style.path;
    copies(o, preview.x0 - 1, preview.x1 + 1, () => {
      line(o, path, alpha(edge, 0.45), 0.15, 4);
      o.setLineDash([0.2, 0.16]);
      line(o, path, light, 0.085, 2.4);
      o.setLineDash([]);
      const k = Math.max(1, 8.5 / (0.25 * css()) / 1.1);
      for (let i = moves; i < pts.length - 1; i += moves) {
        const p = pts[i];
        disc(p.x, p.y, 0.25 * k, color, edge, 0.05 * k);
        disc(p.x, p.y, 0.2 * k, null, light, 0.026 * k);
        o.fillStyle = text;
        o.font = `600 ${0.27 * k}px ${font}`;
        o.textAlign = "center";
        o.fillText(i / moves, p.x, p.y + 0.09 * k);
      }
    });
    const end = pts.at(-1);
    flag(end.x, end.y, color, Math.max(0.95, 18 / css()));
  }

  function drawTrade(now) {
    const flow = still.matches ? 0 : now / 1000, { edge, light } = style.path;
    for (const r of roads) {
      if (!r.active) continue;
      copies(o, r.x0 - 1, r.x1 + 1, () => {
        o.lineCap = "butt";
        line(o, r.open, alpha(edge, 0.75), 0.15, 3.6);
        line(o, r.open, light, 0.105, 2.4);
        o.setLineDash([0.2, 0.44]);
        o.lineDashOffset = -(flow * 0.42) % 0.64;
        line(o, r.open, r.a, 0.105, 2.4);
        o.lineDashOffset -= 0.32;
        line(o, r.open, r.b, 0.105, 2.4);
        o.setLineDash([]);
        o.lineDashOffset = 0;
        o.lineCap = "round";
      });
    }
  }

  function drawProgress(now) {
    const { path, length, edge, light } = style.progress, k = plateScale(), run = still.matches ? 1.2 : ((now / 2600) % 1) * length;
    for (const c of building)
      spot(o, c.x, c.y, 1, () => {
        o.scale(k, k);
        o.setLineDash([1.1, length - 1.1]);
        o.lineDashOffset = -run;
        line(o, path, edge, 0.12);
        line(o, path, light, 0.075);
        o.setLineDash([]);
        o.lineDashOffset = 0;
      });
  }

  function drawFocus() {
    const { light, edge, accent, town, hover: highlight, hex, fill, selectedFill } = style.focus;
    if (selection.townId) {
      const land = lands.find((l) => l.town.id === selection.townId);
      if (land) copies(o, land.x - 7, land.x + 7, () => {
        line(o, land.edge, alpha(light, 0.35), 0.24, 5);
        line(o, land.edge, town, 0.05, 1.6);
      });
    }
    if (hover && !same(hover, selection.bad)) {
      const c = center(hover.q, hover.r);
      spot(o, c.x, c.y, 1.1, () => {
        o.fillStyle = fill;
        o.fill(RING);
        line(o, RING, alpha(edge, 0.45), 0.085, 2.4);
        line(o, RING, highlight, 0.042, 1.2);
      });
    }
    if (selection.hex) {
      const c = center(selection.hex.q, selection.hex.r);
      spot(o, c.x, c.y, 1.1, () => {
        if (selectedFill) {
          o.fillStyle = selectedFill;
          o.fill(RING);
        }
        line(o, RING, edge, 0.17, 4.4);
        line(o, RING, accent, 0.11, 2.8);
        line(o, RING, hex, 0.03, 0.8);
      });
    }
  }

  /** Token radius in plane units. */
  const tokenSize = (type) => {
    const scale = css(), r = Math.min(34, Math.max(style.size.tokenFloor(type, scale), scale * (type === "worker" ? 0.33 : 0.4)));
    return r / scale;
  };
  /** Caravans disappear through the gate while they rest in a town, and messengers when they arrive. */
  const indoors = (x, y) => {
    let gap = Infinity;
    for (const c of gates) gap = Math.min(gap, Math.hypot(nearX(c.x, x) - x, c.y - y));
    return Math.min(1, Math.max(0, (gap - 0.55) * 2.5));
  };
  function drawMovers(now, dt) {
    const list = state ? movers(state, world, now) : [], stacks = new Map();
    const towns = new Set(state?.towns.map((t) => key(t.q, t.r)));
    let unsettled = false;
    drawn = [];
    for (const m of list) {
      let nx = 0, ny = 0;
      if (!m.moving && m.type !== "trader") {
        const k = key(m.q, m.r), n = stacks.get(k) || 0;
        stacks.set(k, n + 1);
        if (m.type === "worker") [nx, ny] = [0.5 - n * 0.42, 0.46];
        else [nx, ny] = [(towns.has(k) ? -0.62 : 0) + n * 0.55, towns.has(k) ? 0.62 : 0];
      }
      const at = nudges.get(m.id) || { x: nx, y: ny }, ease = still.matches ? 1 : 1 - Math.exp(-dt / 140);
      at.x += (nx - at.x) * ease;
      at.y += (ny - at.y) * ease;
      if (Math.hypot(nx - at.x, ny - at.y) > 0.01) unsettled = true;
      nudges.set(m.id, at);
      drawn.push({ m, x: nearX(m.x + at.x, camera.x), y: m.y + at.y, r: tokenSize(m.type) });
    }
    if (nudges.size > drawn.length) for (const id of nudges.keys()) if (!drawn.some((d) => d.m.id === id)) nudges.delete(id);
    drawn.sort((a, b) => a.y - b.y);
    const turn = still.matches ? 0 : now / 1000, { edge, accent, light } = style.focus;
    for (const { m, x, y, r } of drawn)
      spot(o, x, y, r * 2, () => {
        const chosen = m.id === selection.moverId, lit = chosen || m.id === hoverMover?.id;
        if (chosen) {
          disc(0, 0, r * 1.42, "rgba(255,226,140,.3)", edge, r * 0.2);
          disc(0, 0, r * 1.42, null, accent, r * 0.12);
        } else if (lit) disc(0, 0, r * 1.2, null, light, r * 0.14);
        const unitK = (r * ART) / 43;
        if (m.type === "trader" || m.type === "envoy") o.globalAlpha = indoors(x, y);
        if (m.afloat) {
          o.rotate(still.matches ? 0 : Math.sin(turn * 1.8 + m.q) * 0.05);
          if (Math.cos(m.heading) < -0.01) o.scale(-1, 1);
          const shipK = unitK * 1.35;
          picture(o, shipSprite(m.type, m.color, grain(shipK)), SHIP, shipK);
          o.globalAlpha = 1;
          return;
        }
        if (m.status === "gone") o.globalAlpha = 0.45;
        picture(o, tokenSprite(m.type, m.kind, m.color, grain(unitK), style.tokenRim), TOKEN, unitK);
        o.globalAlpha = 1;
        if (m.status === "working" || m.status === "starting") {
          const arc = (TAU * r * 0.93) / 6;
          o.beginPath();
          o.arc(0, 0, r * 0.93, 0, TAU);
          o.setLineDash([arc * 0.55, arc * 0.45]);
          o.lineDashOffset = -turn * r * (m.status === "working" ? 1.1 : 0.4);
          o.lineCap = "butt";
          o.strokeStyle = m.status === "working" ? "#2f8f4e" : "#8d8478";
          o.lineWidth = r * 0.16;
          o.stroke();
          o.setLineDash([]);
          o.lineDashOffset = 0;
          o.lineCap = "round";
        } else if (m.status === "error") {
          disc(0, 0, r * 0.93, null, "#b8261d", r * 0.18);
          disc(r * 0.72, -r * 0.72, r * 0.36, "#c4342a", INK, r * 0.08);
          line(o, new Path2D(`M${r * 0.6} ${-r * 0.84}L${r * 0.84} ${-r * 0.6}M${r * 0.84} ${-r * 0.84}L${r * 0.6} ${-r * 0.6}`), light, r * 0.1);
        }
      });
    return unsettled;
  }

  function drawOver(now, dt) {
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.clearRect(0, 0, over.width, over.height);
    o.lineCap = o.lineJoin = "round";
    if (!still.matches) drawShimmer(now);
    drawReveal(now);
    drawTrade(now);
    drawProgress(now);
    drawPlans();
    drawTargets();
    drawFocus();
    drawPreview();
    return drawMovers(now, dt);
  }

  // Loop ----------------------------------------------------------------------
  /** Milliseconds until the overlay needs another frame, by what is moving on it. What moves out of sight needs none. */
  function rhythm(unsettled) {
    if (unsettled || revealed.size) return 0;
    const seen = drawn.filter((d) => inSight(d.x, d.y, d.r * 2)), travels = (d) => d.m.moving || (d.m.type === "trader" && !still.matches), away = drawn.some(travels);
    if (seen.some(travels)) return 0;
    if (still.matches) return away ? 110 : Infinity; // somebody may come into sight
    if (building.some((c) => inSight(c.x, c.y, 1)) || roads.some((r) => r.active) || seen.some((d) => d.m.afloat || /working|starting|waiting/.test(d.m.status))) return 33;
    return css() < 18 && !away ? Infinity : 110;
  }
  function tick(t) {
    frame = 0;
    const dt = Math.min(64, t - last || 16);
    last = t;
    const moving = camera.step(dt);
    aim();
    const now = Date.now();
    let pending = false;
    if (groundStale) {
      groundStale = false;
      pending = drawGround(moving || input.dragging, input.pinching || !!camera.zoom);
    }
    const unsettled = drawOver(now, dt);
    overStale = false;
    handlers.onFrame?.();
    if (moving && pointer) track(pointer.x, pointer.y);
    if (moving || pending) groundStale = true;
    const wait = groundStale || overStale ? 0 : rhythm(unsettled);
    if (wait === 0) wake();
    else if (wait < Infinity) timer = setTimeout(wake, wait - 8);
  }
  function wake() {
    if (!running || frame) return;
    clearTimeout(timer);
    frame = requestAnimationFrame(tick);
  }
  const moved = () => {
    groundStale = true;
    wake();
  };
  const touch = () => {
    overStale = true;
    wake();
  };

  function resize() {
    const box = container.getBoundingClientRect();
    if (!box.width || !box.height) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const c of [ground, over]) {
      c.width = Math.round(box.width * dpr);
      c.height = Math.round(box.height * dpr);
    }
    camera.resize(box.width, box.height);
    aim();
    groundStale = true;
    if (!running) return;
    // A resized canvas is blank until drawn, so draw before the browser paints it.
    cancelAnimationFrame(frame);
    tick(performance.now());
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  // Pointer ---------------------------------------------------------------------
  const hexUnder = (px, py) => {
    const p = camera.toPlane(px, py), h = hexAt(p.x, p.y);
    return world.tiles.has(key(h.q, h.r)) ? h : null;
  };
  function moverUnder(px, py) {
    let best = null, close = Infinity;
    for (const d of drawn) {
      const x = (d.x - camera.x) * css() + camera.width / 2, y = (d.y - camera.y) * css() + camera.height / 2;
      const gap = Math.hypot(px - x, py - y);
      if (gap < Math.max(d.r * css() + 5, pointer ? 14 : 22) && gap < close) [best, close] = [d.m, gap];
    }
    return best;
  }
  function track(px, py) {
    pointer = { x: px, y: py };
    const hex = hexUnder(px, py), mover = hex && moverUnder(px, py);
    root.style.cursor = mover ? "pointer" : "";
    if (!same(hex, hover) || mover?.id !== hoverMover?.id) touch();
    hover = hex;
    hoverMover = mover;
    handlers.onHover?.(hex, mover, pointer);
  }
  function leave() {
    pointer = null;
    if (!hover) return;
    hover = hoverMover = null;
    touch();
    handlers.onHover?.(null, null, null);
  }
  const input = gestures(root, camera, {
    move: track,
    leave,
    changed: moved,
    pick(px, py) {
      const hex = hexUnder(px, py);
      if (hex) handlers.onPick?.(hex, moverUnder(px, py));
    },
    command(px, py) {
      const hex = hexUnder(px, py);
      if (hex) handlers.onCommand?.(hex);
    },
  });

  // State -----------------------------------------------------------------------
  const polyline = (hexes) => {
    const pts = unwrap(hexes), path = new Path2D(), xs = pts.map((p) => p.x);
    pts.forEach((p, i) => path[i ? "lineTo" : "moveTo"](p.x, p.y));
    return { pts, path, end: pts.at(-1), x0: Math.min(...xs), x1: Math.max(...xs) };
  };

  function placePieces() {
    pieces = [];
    gates = [];
    for (const town of state.towns) {
      const c = center(town.q, town.r), step = townStep(town), { color } = town;
      gates.push(c);
      pieces.push({ x: c.x, y: c.y + 0.12, order: c.y, box: TOWN, sprite: (px) => townSprite(step, color, px) });
      for (const i of town.improvements) {
        const p = center(i.q, i.r);
        pieces.push({ ...p, order: p.y - 0.01, box: PLATE, sprite: (px, base) => improvementSprite(i, color, px, base) });
      }
    }
    for (const city of cities) {
      const c = center(city.q, city.r), shape = shapeOf(city);
      gates.push(c);
      pieces.push({ x: c.x, y: c.y + 0.12, order: c.y, box: CITY, sprite: (px) => citySprite(px, shape) });
    }
    pieces.sort((a, b) => a.order - b.order);
  }

  function survey() {
    const seen = visible(world, state), explored = state.explored === charted ? sheet.explored : new Set(state.explored);
    charted = state.explored;
    const cleared = new Set([...cities.map((c) => key(c.q, c.r)), ...state.finds.filter((f) => !f.prepared?.blocked).map((f) => key(f.q, f.r)), ...state.towns.flatMap((t) => [key(t.q, t.r), ...t.improvements.map((i) => key(i.q, i.r))])]);
    const before = sheet.explored;
    if (before.size && before !== explored && !still.matches) {
      const now = Date.now();
      for (const k of explored)
        if (!before.has(k)) {
          const [q, r] = parse(k), from = state.units.map((u) => distance(u.path?.[0] || u, { q, r }));
          revealed.set(k, now + Math.min(3500, 220 * Math.min(12, ...from)));
        }
    }
    return sheet.update({ explored, seen, cleared });
  }

  return {
    setLook(look) {
      const next = mapStyle(look);
      if (style === next) return;
      style = next;
      camera.overview = style.frameKnown ? knownFrame(state?.explored, world.start) : null;
      root.style.background = style.table;
      sheet.setStyle(style.terrain, lands);
      moved();
    },
    setState(next) {
      if (next.explored !== state?.explored && style.frameKnown) camera.overview = knownFrame(next.explored, world.start);
      state = next;
      cities = next.cities;
      const now = Date.now();
      if (survey()) groundStale = true;
      const placed = state.finds.filter((f) => !f.prepared?.blocked);
      const marks = [...cities.map((c) => [c.id, c.q, c.r, c.townId]), ...placed.map((f) => [f.id, f.q, f.r]),
        ...state.towns.map((t) => [t.id, t.color, t.q, t.r, t.built, ...t.improvements.map((i) => [i.kind, i.q, i.r, i.status, i.rests, i.level])])].join("|");
      if (marks !== landMark) {
        landMark = marks;
        const nextOwners = borders(world, state.towns, cities);
        lands = territories([...state.towns, ...cities], nextOwners);
        let changed = nextOwners.size !== owners.size;
        if (!changed) for (const [k, id] of nextOwners) if (owners.get(k) !== id) { changed = true; break; }
        if (changed) {
          owners = nextOwners;
          sheet.setStyle(style.terrain, lands);
        }
        areas = territories(placed, findLand(world, state.towns, placed, cities));
        building = state.towns.flatMap((t) => t.improvements.filter((i) => i.status === "building" && !i.rests).map((i) => center(i.q, i.r)));
        placePieces();
        groundStale = true;
      }
      const routes = tradeRoutes(state, world).filter((r) => r.path?.length > 1);
      const active = (r) => now - r.last < TRADE_ACTIVE_MS;
      const lanes = marks + routes.map((r) => r.id + active(r)).join();
      if (lanes !== roadMark) {
        roadMark = lanes;
        const covered = state.towns.flatMap((t) => [{ ...center(t.q, t.r), size: 1 }, ...t.improvements.map((i) => ({ ...center(i.q, i.r), size: 0.84 }))]);
        ties = cityRoutes(state, world).filter((r) => r.path?.length > 1).map((r) => road(world, r.path, []));
        roads = routes.map((r) => ({ ...road(world, r.path, covered), a: r.a.color, b: r.b.color, active: active(r) }));
        groundStale = true;
      }
      plans = state.units.filter((u) => u.plan?.length > 1).map((u) => ({ ...polyline(u.plan), color: u.color, founding: !!u.founding }));
      touch();
    },
    setSelection(next) {
      if (next.targets !== selection.targets) {
        reach = next.targets?.size ? { path: new Path2D(), few: next.targets.size < 60 } : null;
        for (const k of next.targets || []) {
          const c = center(...parse(k));
          reach.path.addPath(RING, new DOMMatrix([1, 0, 0, 1, c.x, c.y]));
        }
      }
      selection = next;
      preview = next.path?.length > 1 ? polyline(next.path) : null;
      touch();
    },
    project(q, r, lift = 0) {
      const c = center(q, r);
      return this.projectPoint(c.x, c.y, lift);
    },
    projectPoint(px, py, lift = 0) {
      const x = (nearX(px, camera.x) - camera.x) * css() + camera.width / 2, y = (py - lift - camera.y) * css() + camera.height / 2;
      return { x, y, visible: x > -20 && y > -20 && x < camera.width + 20 && y < camera.height + 20 };
    },
    getCamera: () => camera.get(),
    fitWorld(x, top) {
      camera.fitWorld(x, top);
      moved();
    },
    setCamera(to, { animate = true } = {}) {
      camera.set(to, animate && running);
      moved();
    },
    zoomBy(factor) {
      camera.zoomTo(factor);
      moved();
    },
    start() {
      if (running) return;
      running = true;
      last = 0;
      input.listen(true);
      resize();
    },
    stop() {
      running = false;
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      frame = 0;
      camera.stopMotion();
      input.listen(false);
    },
    destroy() {
      this.stop();
      observer.disconnect();
      input.destroy();
      root.remove();
    },
  };
}

const STAR = new Path2D([...Array(10)].map((_, i) => {
  const a = (i * Math.PI) / 5 - Math.PI / 2, r = i % 2 ? 0.45 : 1;
  return (i ? "L" : "M") + (Math.cos(a) * r).toFixed(3) + " " + (Math.sin(a) * r).toFixed(3);
}).join("") + "z");
