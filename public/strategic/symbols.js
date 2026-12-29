// Drawn symbols: improvements on their plates, walled towns, unit medallions.
import { grown, hash } from "../world.js";
import { INK, PALETTE as P, alpha, grey, hexPath, makeCanvas, mix, pen, spritePx } from "./ink.js";

const WHITE = "#fbf4df", STEEL = "#4d5966", SLATE = "#4b6f8c", RED = "#b8402f", WATER = "#4fa9bf", GLOW = "#f2a03c";

const door = (g, x, y, w, h, fill = "#4a3a30") =>
  g.path(`M${x - w / 2} ${y}v${-h + w / 2}a${w / 2} ${w / 2} 0 0 1 ${w} 0v${h - w / 2}z`, fill, INK, 0.9);

const BUILDINGS = {
  workshop(g) {
    g.path("M15-34q-5-5 0-8t2-7q8 1 6 7 8 0 5 6-4 4-13 2z", "#d9d2c2", "#77746e", 0.9);
    g.path("M11-30h11V2H11z", "#a9583f", INK, 1.4);
    g.path("M17-29h4V0h-4z", "#83402f", null);
    g.path("M8-34h17v6H8z", "#8a5240", INK, 1.3);
    g.path("M8-5h22v27H8z", P.stone, INK, 1.4);
    g.path("M-10-24h24L34-3H10z", STEEL, INK, 1.5);
    g.line("M-2-18h20M4-12h20M9-7h20", "#8697a5", 0.9);
    g.path("M-28 22V-4L-10-22 9-4v26z", P.ivory, INK, 1.5);
    g.line("M-31-1L-10-22 12-1", INK, 5.4);
    g.line("M-30-2L-10-21.5 11-2", P.timber, 3);
    g.path("M-20 22V7q0-9 10-9T0 7v15z", "#3a2a28", INK, 1.3);
    g.path("M-17 22q-1-9 3-11 0 3 2 4 0-7 5-10-1 5 2 8 3 4 1 9z", "#e8702a", null);
    g.path("M-13 22q0-5 3-8 5 4 4 8z", "#ffd35e", null);
    g.path("M4 10h28q-1 6-9 7v4h5v5H8v-5h5v-4q-7-1-9-7z", STEEL, INK, 1.5);
    g.line("M7 11.5h23", "#a9b7c2", 1.6);
  },
  theater(g) {
    g.path("M-27 22V-8h54v30z", P.ivory, INK, 1.5);
    g.path("M-30-8q2-25 30-27Q28-33 30-8z", "#8a4163", INK, 1.6);
    g.path("M6-34q21 3 24 26H16Q17-24 6-34z", "#6b2f4d", null);
    g.path("M-32-10h64v5h-64z", P.brass, INK, 1.2);
    g.path("M-20 22V5Q0-9 20 5v17z", "#43223a", INK, 1.3);
    g.path("M-12 22q12-9 24 0z", P.brass, null);
    g.path("M-20 22V5q9-7 20-7-1 13-13 17-2 3-1 7z", "#d14a38", INK, 1);
    g.path("M20 22V5q-9-7-20-7 1 13 13 17 2 3 1 7z", RED, INK, 1);
    g.line("M-16 20q0-8 1-15M-11 13q4-5 4-13M16 20q0-8-1-15M11 13Q7 8 7 0", "#8a2a22", 0.9);
    g.path("M-32 22h64v5h-64z", P.stone, INK, 1.4);
    g.path("M-9-30Q0-33 9-30v9Q8-13 0-9-8-13-9-21z", WHITE, INK, 1.4);
    g.line("M-6-24q2-3 4 0M2-24q2-3 4 0M-5-18q5 6 10 0", INK, 1.5);
  },
  library(g) {
    g.path("M-27-8h54v24h-54z", "#5b4a44", INK, 1.4);
    g.path("M-25-8h6v22h-6zM-11-8h6v22h-6zM5-8h6v22H5zM19-8h6v22h-6z", P.ivory, INK, 1.1);
    g.path("M-32-13h64v6h-64z", P.ivory, INK, 1.4);
    g.path("M-32-13L0-35l32 22z", SLATE, INK, 1.6);
    g.path("M-19-16L0-29l19 13z", "#a9c3cf", INK, 0.8);
    g.oval(0, -20.5, 3.2, 3.2, P.brass, INK, 0.9);
    g.path("M0 11Q-15 1-33 6v21q18-5 33 4Q15 22 33 27V6Q15 1 0 11z", "#2f5878", INK, 1.6);
    g.path("M0 10Q-13 1-29 4v19q17-3 29 5z", WHITE, INK, 1.1);
    g.path("M0 10Q13 1 29 4v19Q12 20 0 28z", "#eadcbc", INK, 1.1);
    g.line("M-24 9q10-1 19 5M-24 14q10-1 19 5M-24 19q10-1 19 4M5 14q9-6 19-5M5 19q9-6 19-5M5 23q9-5 19-4", "#8d7a5e", 1.1);
  },
  observatory(g) {
    g.path("M-22 24V-3h44v27z", P.ivory, INK, 1.5);
    g.path("M7-3h15v27H7z", P.stone, null);
    g.line("M-19 6h7M-17 14h6M-3 6h6M9 9h8M12 17h7", "#a28d6b", 0.9);
    g.path("M-26 24h52v4h-52z", P.stone, INK, 1.3);
    g.path("M-26-3Q-25-30 0-31T26-3z", "#4f9486", INK, 1.6);
    g.path("M9-29Q25-22 26-3H15Q17-19 9-29z", "#356f68", null);
    g.line("M-15-5q1-14 8-22", "#a8d3c4", 1.4);
    g.path("M-4-3q0-18 6-28l10 2Q9-18 9-3z", "#1f3345", INK, 1.2);
    g.path("M-1-11L21-40l11 8L11-3z", P.brass, INK, 1.6);
    g.path("M6-8L27-36l5 4L11-3z", "#a87a30", null);
    g.path("M18-41l3-4 15 11-3 4z", "#f0cd7e", INK, 1.4);
    g.path("M-28-5h56v5h-56z", P.brass, INK, 1.2);
    door(g, -4, 24, 10, 15);
    g.path("M-27-33l1.5 4 4 1.5-4 1.5-1.5 4-1.5-4-4-1.5 4-1.5z", WHITE, INK, 0.8);
  },
  watchtower(g) {
    g.path("M-15 27l4-40h22l4 40z", P.ivory, INK, 1.6);
    g.path("M4-13h7l4 40H5z", P.stone, null);
    g.line("M-10-3h6M-11 22h7M7 19h5M6-5h5", "#a28d6b", 0.9);
    g.path("M-11-27h22v14h-22z", "#40303a", INK, 1.2);
    g.oval(0, -19, 7, 6, GLOW);
    g.oval(0, -18, 3.5, 4, "#ffe28a");
    g.line("M-12-28v15M12-28v15", INK, 4);
    g.line("M-12-28v15M12-28v15", P.timber, 2.2);
    g.path("M-19-15h38v3l-5 6h-28l-5-6z", P.timber, INK, 1.4);
    g.line("M-10-14v7M0-14v7M10-14v7", "#5c3a22", 0.9);
    g.path("M-19-27L0-46l19 19z", P.terracotta, INK, 1.6);
    g.path("M0-46l19 19H6z", "#97402f", null);
    g.path("M-10 1Q0-2 10 1v10q-1 8-10 12Q-9 19-10 11z", SLATE, INK, 1.5);
    g.line("M-5 10l4 5 7-10", WHITE, 3);
  },
  aqueduct(g) {
    g.path("M-35-14h68v39h-8V8a7 7 0 0 0-14 0v17H7V8A7 7 0 0 0-7 8v17h-5V8a7 7 0 0 0-14 0v17h-9z", P.ivory, INK, 1.6);
    g.path("M28-14h5v39h-5zM9 8h2v17H9zM-10 8h2v17h-2z", P.stone, null);
    for (let x = -30; x < 30; x += 12) door(g, x + 4, -3, 7, 8, "#6b5c50");
    g.line("M-34-1h66", "#a28d6b", 1);
    g.path("M-37-22h74v8h-74z", P.stone, INK, 1.5);
    g.path("M-37-27h73q7 1 6 12-1 18 1 38l-9 1q1-22 0-38 0-5-4-5h-67z", WATER, INK, 1.4);
    g.line("M-33-25h30M3-24.5h22M38-16q-1 18 0 34", "#c4e8ec", 1.4);
    g.path("M26 26q3-6 7-3 3-5 6-1 6-1 6 5-9 4-19-1z", "#dff2f0", INK, 1);
  },
  granary(g) {
    g.path("M5 23V4h23v19q-11 5-23 0z", P.stone, INK, 1.5);
    g.path("M0 6l16-24L33 6Q16 13 0 6z", "#d9a441", INK, 1.6);
    g.path("M16-18L33 6q-6 3-12 3 1-14-5-27z", "#b07c2b", null);
    g.path("M-29 24V-4h32v28q-16 6-32 0z", P.ivory, INK, 1.6);
    g.path("M-7-4H3v28q-4 2-9 2z", P.stone, null);
    g.path("M-36-2l23-34L10-2q-23 9-46 0z", "#ecbd55", INK, 1.6);
    g.path("M-13-36L10-2q-7 3-14 4 1-20-9-38z", "#c48d33", null);
    g.line("M-14-30l-8 27M-13-30l1 29M-18-22l-10 17M22-7l4 11M15-10l-2 16", "#8d6427", 1);
    g.line("M-30 6q15 5 33 0", "#a28d6b", 1.2);
    door(g, -14, 25, 11, 14);
    g.path("M8 27q-3-10 3-13l-3-4h9l-3 4q8 3 5 13z", "#c9a878", INK, 1.4);
    g.path("M20 27q-2-8 2-10l-2-3h8l-2 3q6 3 4 10z", "#b08c5c", INK, 1.4);
  },
  market(g) {
    g.line("M-27-12v36M27-12v36", INK, 5);
    g.line("M-27-12v36M27-12v36", P.timber, 2.8);
    g.path("M-25-10h50V6h-50z", "#5c4438", null);
    g.path("M-26-29h52l8 17h-68z", WHITE, INK, 1.6);
    const stripes = "M-26-29h10l-4 17h-14zM-5-29H5l2 17H-7zM16-29h10l8 17H20z";
    g.path(stripes, "#d14a38", null);
    [-27, -13.5, 0, 13.5, 27].forEach((x, i) =>
      g.path(`M${x - 6.8}-12h13.6v3a6.8 6.8 0 0 1-13.6 0z`, i % 2 ? WHITE : "#d14a38", INK, 1.2));
    g.path("M-30 7h60v18h-60z", "#a86f3f", INK, 1.6);
    g.line("M-29 13h58M-10 8v17M10 8v17", "#6a4326", 1.2);
    for (const [x, y, c] of [[-22, 4, "#e58b2c"], [-15, 4, "#e58b2c"], [-18, -1, "#f0a94a"], [-3, 4, "#7da64a"], [4, 4, "#7da64a"], [17, 4, "#c8402f"], [23, 4, "#c8402f"], [20, -1, "#dc5c46"]])
      g.oval(x, y, 4.2, 4.2, c, INK, 1);
    g.oval(0, -33, 9, 9, "#f0c763", INK, 1.6);
    g.oval(0, -33, 5.5, 5.5, P.brass, "#8a6424", 1);
  },
  farm(g) {
    g.path("M-36 27q4-15 36-16 32 1 36 16z", "#c9a53f", INK, 1.4);
    g.line("M-26 26Q-18 15-6 12M-13 26q2-9 7-14M2 26l1-14M17 26Q14 17 9 12M29 26Q22 16 14 12", "#7c6a26", 1.3);
    g.path("M-13 17L-8-14H8l5 31q-13 5-26 0z", P.ivory, INK, 1.6);
    g.path("M2-14h6l5 31q-4 2-8 2z", P.stone, null);
    door(g, -2, 18, 8, 12);
    g.path("M-3-5h5v5h-5z", "#4a3a30", INK, 0.8);
    g.path("M-11-13Q-9-26 0-27t11 14z", P.terracotta, INK, 1.6);
    g.at(0, -16, 1, () => {
      g.ctx.rotate(0.62);
      for (let i = 0; i < 4; i++) {
        g.path("M2-2h7v-25H2z", WHITE, INK, 1.2);
        g.line("M2-20h7M2-14h7M2-8h7", "#a28d6b", 0.9);
        g.line("M0 0v-28", "#5c3a22", 2.2);
        g.ctx.rotate(Math.PI / 2);
      }
    });
    g.oval(0, -16, 3, 3, P.brass, INK, 1.2);
    g.path("M19 26q-1-12 7-12t7 12z", "#ecc963", INK, 1.3);
  },
  monument(g) {
    g.path("M-29 27v-6h58v6z", P.stone, INK, 1.5);
    g.path("M-22 21v-6h44v6z", P.ivory, INK, 1.4);
    g.path("M-14 15V6h28v9z", P.ivory, INK, 1.4);
    g.path("M5 6h9v9H5z", P.stone, null);
    g.path("M-9 6l3-30h12l3 30z", WHITE, INK, 1.6);
    g.path("M1-24h5l3 30H2z", P.stone, null);
    g.line("M-4-14h5M-4-9h5M-5-4h6M-5 1h6", "#a28d6b", 1.1);
    g.path("M0-46l4.6 9 10 1.3-7.3 7 1.9 9.9L0-23.5l-9.2 4.7 1.9-9.9-7.3-7 10-1.3z", "#f3c552", INK, 1.6);
    g.path("M0-46l4.6 9 10 1.3-7.3 7 1.9 9.9L0-23.5z", P.brass, null);
    g.line("M-17 13Q-29 3-22-14M17 13Q29 3 22-14", "#3f6b3a", 2);
    for (const side of [-1, 1])
      g.at(0, 0, 1, () => {
        g.ctx.scale(side, 1);
        for (const [x, y] of [[20, -12], [23, -4], [23, 4], [19, 11]]) g.path(`M${x} ${y}q9-1 9-8-9 0-9 8z`, "#6f9b4a", INK, 0.9);
      });
  },
};

/** Bounds of a plate in art units, symbols may rise above the hexagon. */
export const PLATE = [-50, -52, 50, 52];
const layer = (box, px, draw) => {
  const c = makeCanvas((box[2] - box[0]) * px, (box[3] - box[1]) * px), ctx = c.getContext("2d");
  ctx.setTransform(px, 0, 0, px, -box[0] * px, -box[1] * px);
  draw(ctx);
  return c;
};
const lay = (ctx, box, px, img) => ctx.drawImage(img, box[0], box[1], img.width / px, img.height / px);

const outer = hexPath(47, 7), inner = hexPath(38.5, 5);
function plate(g, color, ground) {
  g.at(1.5, 3, 1, () => g.path(outer, alpha(INK, 0.3), null));
  g.path(outer, color, mix(color, INK, 0.65), 2);
  g.path(inner, ground, mix(color, INK, 0.55), 1.3);
  g.path(hexPath(42.8, 6), null, alpha("#fff3d0", 0.6), 1);
}

const GROUNDED_BUILDINGS = {
  workshop: BUILDINGS.workshop,
  observatory: BUILDINGS.observatory,
  aqueduct: BUILDINGS.aqueduct,
  granary: BUILDINGS.granary,
  farm: BUILDINGS.farm,
  monument: BUILDINGS.monument,
  theater(g) {
    g.path("M-26 22V-6h52v28z", P.ivory, INK, 1.25);
    g.path("M14-6h12v28H14z", P.stone, null);
    g.path("M-29-6q2-24 29-26Q27-30 29-6z", "#8a4163", INK, 1.3);
    g.path("M6-31q20 3 23 25H16Q17-22 6-31z", "#6b2f4d", null);
    g.path("M-31-8h62v4.5h-62z", P.brass, INK, 1);
    g.path("M-18 22V6Q0-6 18 6v16z", "#43223a", INK, 1.15);
    g.path("M-11 22q11-8 22 0z", P.brass, null);
    g.path("M-18 22V6q8-6 18-6-1 12-11 16-2 2-1 6z", "#d14a38", INK, 0.9);
    g.path("M18 22V6q-8-6-18-6 1 12 11 16 2 2 1 6z", RED, INK, 0.9);
    g.path("M-31 22h62v4.5h-62z", P.stone, INK, 1.2);
    g.path("M-6-26Q0-28 6-26v6Q5-14 0-11-5-14-6-20z", WHITE, INK, 1.1);
    g.line("M-3.5-21q1.5-2 3 0M.5-21q1.5-2 3 0M-3-16.5q3 3.5 6 0", INK, 1.1);
  },
  library(g) {
    g.path("M-27-6h54v25h-54z", "#5b4a44", INK, 1.2);
    g.path("M-24-6h6v24h-6zM-10-6h6v24h-6zM4-6h6v24H4zM18-6h6v24h-6z", P.ivory, INK, 1);
    g.path("M-31-11h62v5.5h-62z", P.ivory, INK, 1.2);
    g.path("M-31-11L0-33l31 22z", SLATE, INK, 1.35);
    g.path("M-18-14L0-27l18 13z", "#a9c3cf", INK, 0.8);
    g.oval(0, -18.5, 2.8, 2.8, P.brass, INK, 0.85);
    g.path("M-30 19h60v5h-60z", P.stone, INK, 1.2);
    // Neatly scaled open book on the front steps instead of oversized floating sticker
    g.path("M0 11Q-11 4-23 7v15q12-3 23 3Q11 19 23 22V7Q11 4 0 11z", "#2f5878", INK, 1.25);
    g.path("M0 10Q-9 4-20 6v13q11-2 20 3.5z", WHITE, INK, 0.95);
    g.path("M0 10Q9 4 20 6v13Q9 17 0 22.5z", "#eadcbc", INK, 0.95);
    g.line("M-16 10q7-1 13 3M-16 14.5q7-1 13 3M3 13q6-4 13-3M3 17.5q6-4 13-3", "#8d7a5e", 0.9);
  },
  watchtower(g, v = 0, color = P.terracotta, dark = false) {
    g.path("M-18 26h36v4h-36z", P.stone, INK, 1.1);
    if (v === 0) g.path("M-25 26v-9h9v9z", P.stone, INK, 1);
    if (v === 2) {
      g.path("M13 26v-11l9 4v7z", "#b5854f", INK, 1);
      g.line("M13 18l9 3M17 17v9", "#6a4326", 0.8);
    }
    g.path("M-13 26l3-38h20l3 38z", P.ivory, INK, 1.25);
    g.path("M3-12h7l3 38H4z", P.stone, null);
    g.line("M-8-2h5M-9 20h6M6 17h4M5-5h4", "#a28d6b", 0.8);
    g.path("M-10-25h20v13h-20z", "#40303a", INK, 1);
    if (dark) g.oval(0, -18, 12, 10, alpha("#ffcb66", 0.24), null);
    g.oval(0, -18, 6, 5.2, GLOW);
    g.oval(0, -17.5, 3, 3.4, "#ffe596");
    g.line("M-11-26v14M11-26v14", INK, 3);
    g.line("M-11-26v14M11-26v14", P.timber, 1.7);
    g.path("M-17-14h34v2.8l-4 5.2h-26l-4-5.2z", P.timber, INK, 1.15);
    g.line("M-8-13v6M0-13v6M8-13v6", "#5c3a22", 0.8);
    g.path("M-18-25L0-44l18 19z", P.terracotta, INK, 1.3);
    g.path("M0-44l18 19H5z", "#97402f", null);
    if (v === 1) {
      g.line("M0-44v-11", INK, 1.05);
      g.path("M0-55q6-2.5 11 1l-3 2.5 3 3q-6-2.5-11 0z", color, INK, 0.85);
    }
    // Compact integrated heraldic shield so adjacent watchtowers stay calm
    g.path("M-7 3Q0 1 7 3v7q-1 6-7 9Q-6 16-7 10z", SLATE, INK, 1.1);
    g.line("M-3.5 9.5l2.8 3.5 4.8-7", WHITE, 2.1);
  },
  market(g) {
    g.line("M-25-9v33M25-9v33", INK, 4.2);
    g.line("M-25-9v33M25-9v33", P.timber, 2.4);
    g.path("M-23-7h46V8h-46z", "#5c4438", null);
    g.path("M-24-25h48l8 16h-64z", WHITE, INK, 1.35);
    const stripes = "M-24-25h9.5l-4 16h-13.5zM-4.5-25H4.5l2 16H-6.5zM14.5-25h9.5l8 16H18.5z";
    g.path(stripes, "#d14a38", null);
    [-25, -12.5, 0, 12.5, 25].forEach((x, i) =>
      g.path(`M${x - 6.3}-9h12.6v2.8a6.3 6.3 0 0 1-12.6 0z`, i % 2 ? WHITE : "#d14a38", INK, 1));
    g.path("M-28 8h56v17h-56z", "#a86f3f", INK, 1.35);
    g.line("M-27 14h54M-9 9v16M9 9v16", "#6a4326", 1);
    for (const [x, y, c] of [[-20, 5, "#e58b2c"], [-13.5, 5, "#e58b2c"], [-16.5, 0.5, "#f0a94a"], [-2.5, 5, "#7da64a"], [4, 5, "#7da64a"], [15.5, 5, "#c8402f"], [21.5, 5, "#c8402f"], [18.5, 0.5, "#dc5c46"]])
      g.oval(x, y, 3.8, 3.8, c, INK, 0.9);
    // Compact brass roof finial instead of huge floating coin
    g.path("M-8-25q2-6 8-6t8 6z", P.brass, INK, 1.1);
    g.oval(0, -33, 3.2, 3.2, "#f2cf70", INK, 1);
  },
};

const FLIPPABLE = new Set(["workshop", "observatory", "aqueduct", "granary", "farm"]);
const FOOTPRINT = { watchtower: 0.84, monument: 0.86, observatory: 0.94, granary: 0.98, workshop: 1.0, library: 1.06, theater: 1.06, market: 1.08, farm: 1.12, aqueduct: 1.14 };

function yardProps(g, v, dark, span, dx, dy) {
  const leaf = dark ? "#4a7242" : "#5f8c47", lit = dark ? "#689254" : "#88b25d", stone = dark ? "#7d7a70" : "#b8ae98";
  const x = span * 20, y = 16 + dy;
  if (v === 0) {
    g.oval(dx - x, y, 4, 2.7, leaf, INK, 0.65);
    g.oval(dx - x - 1, y - 0.8, 1.9, 1.4, lit, null);
    g.oval(dx + x + 1, y + 1.5, 2.6, 1.5, stone, alpha(INK, 0.45), 0.55);
  } else if (v === 1) {
    g.oval(dx + x, y, 4, 2.7, leaf, INK, 0.65);
    g.oval(dx + x - 1, y - 0.8, 1.9, 1.4, lit, null);
    g.oval(dx - x, y + 1.8, 2.8, 1.5, stone, alpha(INK, 0.45), 0.55);
  } else {
    g.oval(dx - x, y - 1, 3.2, 2.2, leaf, INK, 0.65);
    g.oval(dx + x - 1, y, 3.4, 2.3, leaf, INK, 0.65);
  }
}

function groundedImprovement(ctx, px, kind, status, level, color, base, v) {
  const g = pen(ctx, px), draw = GROUNDED_BUILDINGS[kind] || BUILDINGS.workshop;
  const dark = !!base.dark, fp = FOOTPRINT[kind] || 1;
  const dx = [0, -3, 3][v], dy = [-2, -3.5, -0.5][v];
  const flip = v === 1 && FLIPPABLE.has(kind) ? -1 : 1;
  const piece = (p) => p.at(dx, dy, 0.71, () => {
    if (flip < 0) p.ctx.scale(-1, 1);
    draw(p, v, color, dark);
  });

  if (status === "planned") {
    g.at(dx, dy + 2, 1, () => (base.planned ? base.planned(g, color, fp) : base.draw(g, color, P.parchment, status, fp)));
    ctx.globalAlpha = dark ? 0.72 : 0.58;
    lay(ctx, PLATE, px, layer(PLATE, px, (c) => piece(pen(c, px, (col) => (col[0] === "#" ? mix(grey(col), dark ? "#a8c6d8" : "#5d7486", 0.38) : col)))));
    ctx.globalAlpha = 1;
    return;
  }
  if (status === "building" || status === "rests") {
    const stalled = status === "rests";
    g.at(dx, dy + 2, 1, () => base.draw(g, color, P.parchment, status, fp));
    const art = layer(PLATE, px, (c) => piece(pen(c, px, stalled ? (col) => (col[0] === "#" ? mix(col, grey(col), 0.48) : col) : (col) => col)));
    ctx.globalAlpha = stalled ? (dark ? 0.46 : 0.4) : (dark ? 0.52 : 0.44);
    lay(ctx, PLATE, px, art);
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-50, 2, 100, 60);
    ctx.clip();
    lay(ctx, PLATE, px, art);
    ctx.restore();
    // Light flank scaffolding tailored to the building's width
    const sw = Math.round(22 * fp);
    const frame = `M${-sw + dx} ${20 + dy}V${-18 + dy}M${sw + dx} ${20 + dy}V${-18 + dy}M${-sw - 3 + dx} ${-11 + dy}h${sw * 2 + 6}M${-sw - 3 + dx} ${5 + dy}h10M${sw - 7 + dx} ${5 + dy}h10`;
    g.line(frame, INK, 2.3);
    g.line(frame, stalled ? "#9aa3a8" : "#c79455", 1.2);
    g.line(`M${sw - 5 + dx} ${20 + dy}V${-13 + dy}M${sw + dx} ${20 + dy}V${-13 + dy}M${sw - 5 + dx} ${15 + dy}h5M${sw - 5 + dx} ${9 + dy}h5M${sw - 5 + dx} ${3 + dy}h5M${sw - 5 + dx} ${-3 + dy}h5M${sw - 5 + dx} ${-9 + dy}h5`, INK, 0.9);
    if (stalled) {
      g.oval(18 + dx, -18 + dy, 8, 8, dark ? "#4c5961" : "#5c6870", INK, 1.3);
      g.line(`M${15.5 + dx} ${-21.5 + dy}v7M${20.5 + dx} ${-21.5 + dy}v7`, WHITE, 2.2);
    }
    return;
  }
  if (status === "failed") {
    g.at(dx, dy + 2, 1, () => base.draw(g, "#77736c", "#b5afa2", status, fp));
    const art = layer(PLATE, px, (c) => piece(pen(c, px, (col) => (col[0] === "#" ? grey(col) : col))));
    for (const [cut, x, y, turn] of [
      ["M-60-60H2L-4-16 4-4-3 8 2 60h-62z", -1.5, 0, -0.03],
      ["M60-60H2L-4-16 4-4-3 8 2 60h58z", 4.5, 3.5, 0.14],
    ]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(turn);
      ctx.clip(new Path2D(cut));
      lay(ctx, PLATE, px, art);
      ctx.restore();
    }
    g.path(`M${-22 + dx} ${20 + dy}l4-5 6 1 4 4zM${8 + dx} ${21 + dy}l4-4.5 6 1 3 3.5z`, "#8d887d", INK, 1);
    g.oval(19 + dx, -19 + dy, 9, 9, "#b33a30", INK, 1.35);
    g.line(`M${15.5 + dx} ${-22.5 + dy}l7 7M${22.5 + dx} ${-22.5 + dy}l-7 7`, WHITE, 2.6);
    return;
  }
  g.at(dx, dy + 2, 1, () => base.draw(g, color, P.parchment, status, fp));
  yardProps(g, v, dark, fp, dx, dy);
  piece(g);
  const n = Math.min(3, Math.max(1, level || 1));
  const pipFill = dark ? "#f0ca68" : "#e6be58", pipEdge = dark ? "#1a221d" : "#5e4e34";
  const py = 24.5 + dy;
  for (let i = 0; i < n; i++) {
    const x = dx + (i - (n - 1) / 2) * 8.2;
    g.path(`M${x} ${py}l3 3-3 3-3-3z`, pipFill, pipEdge, 0.95);
  }
}

/** @param base draws what the building stands on: the plate of the atlas, or one of the page that shows other looks */
function improvement(ctx, px, kind, status, level, color, baseSpec = {}, v = 0) {
  if (baseSpec?.grounded) return groundedImprovement(ctx, px, kind, status, level, color, baseSpec, v);
  const { draw: base = plate, planned } = typeof baseSpec === "function" ? { draw: baseSpec } : (baseSpec || {});
  const g = pen(ctx, px), draw = BUILDINGS[kind] || BUILDINGS.workshop;
  const small = (p) => p.at(0, 1, 0.84, draw);
  if (status === "planned") {
    if (planned || base !== plate) (planned ?? base)(g, color, P.parchment, status);
    else {
      g.path(outer, alpha(P.parchment, 0.62), null);
      ctx.setLineDash([9, 6]);
      g.path(outer, null, alpha(P.ivory, 0.9), 5.5);
      g.path(outer, null, mix(color, INK, 0.25), 3);
      ctx.setLineDash([]);
    }
    ctx.globalAlpha = 0.6;
    lay(ctx, PLATE, px, layer(PLATE, px, (c) => small(pen(c, px, (v) => (v[0] === "#" ? mix(grey(v), "#5d7486", 0.3) : v)))));
    ctx.globalAlpha = 1;
    return;
  }
  if (status === "building") {
    base(g, mix(color, P.parchment, 0.25), mix(color, "#efe0ba", 0.86));
    const art = layer(PLATE, px, (c) => small(pen(c, px)));
    ctx.globalAlpha = 0.4;
    lay(ctx, PLATE, px, art);
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-50, 0, 100, 60);
    ctx.clip();
    lay(ctx, PLATE, px, art);
    ctx.restore();
    const poles = "M-28 27V-31M28 27V-31M-32-17h64M-32 2h64M-28-17L-12 2";
    g.line(poles, INK, 3.6);
    g.line(poles, "#c08a4e", 1.9);
    g.line("M20 27V-20M26 27V-20M20 21h6M20 14h6M20 7h6M20-5h6M20-12h6", INK, 1.2);
    return;
  }
  if (status === "failed") {
    base(g, "#77736c", "#b5afa2");
    const art = layer(PLATE, px, (c) => small(pen(c, px, (v) => (v[0] === "#" ? grey(v) : v))));
    for (const [cut, x, y, turn] of [
      ["M-60-60H4L-5-22 5-6-4 8 3 60h-63z", -2, 0, -0.03],
      ["M60-60H4L-5-22 5-6-4 8 3 60h57z", 6, 5, 0.17],
    ]) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(turn);
      ctx.clip(new Path2D(cut));
      lay(ctx, PLATE, px, art);
      ctx.restore();
    }
    g.path("M-34 28l5-7 7 1 5 6zM12 29l5-6 8 1 4 5z", "#8d887d", INK, 1.2);
    g.oval(26, -26, 13, 13, "#a8322a", INK, 1.8);
    g.line("M20.5-31.5l11 11M31.5-31.5l-11 11", WHITE, 4);
    return;
  }
  base(g, color, mix(color, "#f3e7c8", 0.74));
  g.shadow(3, 24, 31, 6, 0.2);
  small(g);
  const n = Math.min(3, Math.max(1, level || 1));
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 13;
    g.path(`M${x} 34.5l6 6-6 6-6-6z`, "#f6cf6d", INK, 1.5);
  }
}

// Towns ---------------------------------------------------------------------

const windows = (g, d) => g.path(d, "#4a3f3c", null);
function house(g, roof) {
  g.path("M-15-15L1-12 16-18V-4L1 3l-16-4z", P.ivory, INK, 1.1);
  g.path("M1-12l15-6V-4L1 3z", P.stone, null);
  windows(g, "M-11-9h3v5h-3zM-5-8h3v5h-3zM5-9l3-1v5l-3 1z");
  g.path("M-19-14L-8-27l18-5 9 13L1-10z", roof[0], INK, 1.2);
  g.path("M1-10l9-22 9 13z", roof[1], null);
  g.line("M-13-20l15 5M-9-25l13 5", roof[2], 0.8);
}
function turret(g, roof, flag) {
  g.path("M-8-22h16V-2Q0 2-8-2z", P.ivory, INK, 1.1);
  g.path("M2-22h6V-2Q5 0 2 0z", P.stone, null);
  windows(g, "M-4-15h3v7h-3z");
  g.path("M-11-20L0-39l11 19q-11 5-22 0z", roof[0], INK, 1.2);
  g.path("M0-39l11 19q-4 2-8 2 1-11-3-21z", roof[1], null);
  if (flag) {
    g.line("M0-38v-15", INK, 1.3);
    g.path("M0-54q7-3 14 1l-4 3 4 4q-7-3-14 0z", flag, INK, 1);
  }
}
const merlons = (x0, y0, x1, y1, n, h) => {
  let d = `M${x0} ${y0}`;
  const dx = (x1 - x0) / (n * 2 - 1), dy = (y1 - y0) / (n * 2 - 1);
  for (let i = 0; i < n * 2 - 1; i++) d += `v${i % 2 ? 4 : i ? -4 : 0}l${dx.toFixed(2)} ${dy.toFixed(2)}`;
  return `${d}V${y1 + h}L${x0} ${y0 + h}z`;
};
function wall(g, timber) {
  const lit = timber ? "#b0804c" : P.ivory, dim = timber ? "#8a5f36" : P.stone;
  g.path(merlons(-40, 4, 0, 18, 6, 14), lit, INK, 1.2);
  g.path(merlons(0, 18, 40, 4, 6, 14), dim, INK, 1.2);
  g.line(timber ? "M-34 8v11M-28 10v11M-22 12v11M-16 14v11M16 14v11M22 12v11M28 10v11M34 8v11" : "M-36 12l9 3M-24 19l8 3M-34 17l6 2M14 24l8-3M27 14l8-3M20 18l7-2", timber ? "#6a4526" : "#a28d6b", 0.9);
}
function bastion(g, roof) {
  g.path("M-8-18H8V6Q0 11-8 6z", P.ivory, INK, 1.2);
  g.path("M2-18h6V6Q5 9 2 9z", P.stone, null);
  windows(g, "M-4-8h2.5v7H-4z");
  if (roof) {
    g.path("M-11-17L0-34l11 17q-11 5-22 0z", roof[0], INK, 1.2);
    g.path("M0-34l11 17q-4 2-8 2 1-10-3-19z", roof[1], null);
  } else g.path("M-10-24h5v3h3v-3h4v3h3v-3h5v8h-20z", P.ivory, INK, 1.1);
}
function gatehouse(g) {
  g.path("M-11-12h5v3h3v-3h6v3h3v-3h5V13H-11z", P.ivory, INK, 1.3);
  g.path("M5-12h6V13H5z", P.stone, null);
  door(g, 0, 13, 10, 15, "#5c3a22");
  g.line("M0 0v12M-3 1v11M3 1v11", "#2e1f18", 0.8);
}
function keep(g, roof, flag) {
  g.path("M-17-20h34V6h-34z", P.ivory, INK, 1.3);
  g.path("M6-20h11V6H6z", P.stone, null);
  windows(g, "M-12-12h3v7h-3zM-4-12h3v7h-3zM9-12h3v7H9z");
  g.path("M-19-19Q-17-42 0-45q17 3 19 26z", roof[0], INK, 1.4);
  g.path("M4-44q13 5 15 25H9Q10-34 4-44z", roof[1], null);
  g.line("M-11-22q1-11 7-18M-2-22q-1-12 1-20", roof[2], 0.9);
  g.path("M-20-21h40v4h-40z", P.brass, INK, 1);
  g.line("M0-45v-18", INK, 1.4);
  g.path("M0-64q9-4 18 1l-5 4 5 5q-9-4-18 0z", flag, INK, 1.1);
}

/** Town growth in five steps from its finished improvements. */
export const townStep = (town) => [1, 3, 5, 9].filter((n) => grown(town) >= n).length;
export const TOWN = [-68, -88, 68, 58];
const TOWN_SIZE = [0.86, 0.95, 1.04, 1.12, 1.2];

function town(ctx, px, step, color) {
  const g = pen(ctx, px), roof = [color, mix(color, INK, 0.4), mix(color, "#fff1cf", 0.5)];
  const k = TOWN_SIZE[step];
  g.shadow(4, 23, 50 * k, 20 * k, 0.25);
  g.oval(0, 19, 47 * k, 18.5 * k, "#d3bd8a", alpha(INK, 0.55), 1);
  g.path("M-9 35q8-8 5-14h9q-1 8 7 17z", "#e6d3a4", null);
  const put = (x, y, s, draw, ...args) => g.at(x * k, y * k, s * k, () => draw(g, ...args));
  if (step === 0) {
    put(-20, 12, 0.8, house, [P.timber, "#5c3a22", "#c08a4e"]);
    put(21, 13, 0.8, house, [P.timber, "#5c3a22", "#c08a4e"]);
    put(0, 9, 1.15, house, roof);
    g.line("M0-28v-22", INK, 1.6);
    g.path("M0-51q10-4 20 1l-6 5 6 5q-10-4-20 0z", color, INK, 1.2);
    put(-6, 31, 0.75, house, roof);
    return;
  }
  const plan = [
    null,
    { houses: [[-23, 2, 0.85], [21, 2, 0.85], [-9, 13, 0.8], [13, 15, 0.8]], tower: [[0, 0, 1]] },
    { houses: [[-25, 1, 0.85], [24, 1, 0.85], [-12, -6, 0.8], [13, -5, 0.8], [-13, 13, 0.85], [13, 14, 0.85]], tower: [[0, 1, 1.15]], bastion: true },
    { houses: [[-27, -1, 0.85], [27, -1, 0.85], [-14, -12, 0.75], [15, -11, 0.75], [-16, 11, 0.9], [16, 12, 0.9]], tower: [[-24, -4, 0.8], [24, -4, 0.8]], keep: 0.8, bastion: true },
    { houses: [[-29, 0, 0.8], [29, 0, 0.8], [-10, -16, 0.7], [12, -16, 0.7], [-18, 10, 0.9], [18, 11, 0.9], [0, 15, 0.8]], tower: [[-31, -8, 0.95], [31, -8, 0.95], [-17, -16, 0.95], [17, -16, 0.95]], keep: 1, bastion: true },
  ][step];
  const back = plan.houses.filter((h) => h[1] < 5), front = plan.houses.filter((h) => h[1] >= 5);
  for (const [x, y, s] of plan.keep ? plan.tower : []) put(x, y, s, turret, roof, step === 4 ? color : null);
  for (const [x, y, s] of back) put(x, y, s, house, roof);
  if (plan.keep) put(0, 4, plan.keep, keep, roof, color);
  else for (const [x, y, s] of plan.tower) put(x, y, s, turret, roof, color);
  for (const [x, y, s] of front) put(x, y, s, house, roof);
  put(0, 10, 1.05, wall, step === 1);
  if (plan.bastion) {
    put(-41, 18, 0.95, bastion, step > 2 && roof);
    put(41, 18, 0.95, bastion, step > 2 && roof);
  }
  put(0, 27, 1, gatehouse);
  if (step === 4) {
    put(-22, 27, 0.85, bastion, roof);
    put(22, 27, 0.85, bastion, roof);
  }
}

// Units ---------------------------------------------------------------------

const turned = (angle, draw) => (g) => {
  g.ctx.rotate(angle);
  draw(g);
};
const cut = (g, d, fill = P.ivory) => g.path(d, fill, INK, 2.2);
const GLYPHS = {
  settler(g) {
    cut(g, "M20 6l9 5", null);
    cut(g, "M-22 3q-6-21 4-22 13 4 27 0 11 2 11 22z");
    g.line("M-12-17q-5 9-2 19M-1-16q-3 9-1 18M9-17q1 9 0 19", "#a28d6b", 1.6);
    cut(g, "M-25 3h48l-4 9h-40z", "#c08a4e");
    for (const x of [-13, 11]) {
      g.oval(x, 14, 8, 8, P.ivory, INK, 2.2);
      g.line(`M${x - 7} 14h14M${x} 7v14`, INK, 1.4);
      g.oval(x, 14, 2, 2, INK);
    }
  },
  scout(g) {
    cut(g, "M-10-23H8q-2 11 1 19 14 4 18 12v8h-37q-1-20 0-39z");
    cut(g, "M-12 16h40v6h-14l-3-2-4 2h-19z", "#c08a4e");
    cut(g, "M-13-25h24v8h-24z", "#c08a4e");
    g.line("M-2-6h10M-2 0h13", INK, 2);
  },
  trader(g) {
    cut(g, "M-22 22l2-17q-5-4-4-12 1-7 6-8l6 3 5-9 7 8 5-1 5 5q5 0 5-7l0-7q1-6 7-6l8 3-1 5-7 1q0 16-6 21-3 3-6 4l2 17h-5L5 7Q-4 9-12 6l-4 16z");
    cut(g, "M-13-8q8-7 15 0l2 9q-10 4-19 0z", "#d8ab54");
    g.line("M-6-10l0 12", "#8a5a34", 2);
  },
  envoy(g) { // a sealed letter
    cut(g, "M-24-15h48v32h-48z");
    g.line("M-23 16L-6 0M23 16L6 0", "#a28d6b", 1.8);
    cut(g, "M-24-15h48L3 5q-3 2.500-6 0z");
    g.oval(0, 5, 5.500, 5.500, P.brass, INK, 1.600);
  },
  workshop: turned(0.7, (g) => {
    cut(g, "M-3-6h6v31h-6z", "#c08a4e");
    cut(g, "M-15-21h22q6 1 10 8l-10 5h-22z");
  }),
  theater(g) {
    cut(g, "M-18-18Q0-25 18-18v14Q16 13 0 22-16 13-18-4z");
    g.line("M-12-7q4-6 9 0M3-7q4-6 9 0M-9 4q9 11 18 0", INK, 3);
  },
  library(g) {
    cut(g, "M20-25Q-10-22-13 6l-8 17 4 2 7-13Q14 8 20-25z");
    g.line("M12-15Q-4-6-11 11M-7-3l1 8M-1-9l3 9M6-14l4 7", "#8d7a5e", 1.5);
  },
  observatory: turned(-0.6, (g) => {
    cut(g, "M-26-5h14V5h-14z", "#c08a4e");
    cut(g, "M-13-7H4V7h-17z");
    cut(g, "M3-10h20v20H3z");
    cut(g, "M22-12h5v24h-5z", P.brass);
  }),
  watchtower(g) {
    cut(g, "M0-24q9 6 20 6 1 28-20 42-21-14-20-42 11 0 20-6z");
    g.line("M-9 0l7 8L10-8", INK, 4.5);
  },
  aqueduct: turned(0.65, (g) => {
    cut(g, "M-3-16h6v41h-6z", "#c08a4e");
    cut(g, "M-25-6q8-18 25-18T25-6Q13-14 0-14T-25-6z");
  }),
  granary(g) {
    cut(g, "M-8-22H8L4-13q15 7 15 22 0 14-11 14H-8Q-19 23-19 9q0-15 15-22z");
    g.line("M-5-12H5", "#8a5a34", 3);
    g.line("M0 18V-2M0 14q-7-1-7-7M0 14q7-1 7-7M0 6q-6-1-6-6M0 6q6-1 6-6", "#a87a30", 2);
  },
  market(g) {
    g.oval(0, 0, 21, 21, P.ivory, INK, 2.2);
    g.oval(0, 0, 14.5, 14.5, "#f0c763", INK, 1.6);
    cut(g, "M0-9l7 9-7 9-7-9z");
  },
  farm: turned(0.5, (g) => {
    cut(g, "M-2.5-4h5v29h-5z", "#c08a4e");
    cut(g, "M-14-24h4.5v13q1 4 7 4v-17h5v17q6 0 7-4v-13H14v15q-1 8-9 9H-5q-8-1-9-9z");
  }),
  monument(g) {
    cut(g, "M0-25l7.5 15.5 17 2.2-12.5 12L15 22 0 13.5-15 22l3-17.3-12.5-12 17-2.2z");
  },
};

export const TOKEN = [-50, -50, 50, 50];
function medallion(ctx, px, glyph, color, rim = "#f0d594") {
  const g = pen(ctx, px);
  g.shadow(2.5, 4.5, 43, 43, 0.38);
  g.oval(0, 0, 43, 43, rim, INK, 2.4);
  g.oval(0, 0, 37, 37, mix(color, INK, 0.22), mix(color, INK, 0.7), 2.2);
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, 7);
  ctx.clip();
  g.oval(-6, -10, 34, 32, alpha(mix(color, "#fff1cf", 0.35), 0.55));
  ctx.restore();
  g.at(0, 0, 1.05, GLYPHS[glyph] || GLYPHS.workshop);
}
const glyphOf = (type, kind) => (type === "worker" ? kind : type);

export const SHIP = [-50, -56, 50, 50];
/** Bow to the right. Traders sail a two-masted merchantman with striped sails. */
function ship(ctx, px, merchant, color) {
  const g = pen(ctx, px), dark = mix(color, INK, 0.45), light = mix(color, "#fff1cf", 0.35);
  g.shadow(2, 34, 40, 8, 0.35);
  g.line("M-46 34q8-6 16 0t16 0 16 0 16 0 16 0", "#e6f6f1", 2.4);
  const mast = (x, top) => {
    g.line(`M${x} 12V${top}`, INK, 5);
    g.line(`M${x} 12V${top}`, P.timber, 2.6);
  };
  const sail = (x, y, w, h) => {
    const d = `M${x - w} ${y}q${w}-6 ${w * 2} 0 ${w * 0.42} ${h / 2} 0 ${h}-${w}-6-${w * 2} 0 ${w * 0.42}-${h / 2} 0-${h}z`;
    g.path(d, merchant ? "#fbf4df" : color, null);
    ctx.save();
    ctx.clip(new Path2D(d));
    if (merchant) g.path([-0.75, 0, 0.75].map((k) => `M${x + w * k} ${y - 9}h${w * 0.42}v${h + 18}h-${w * 0.42}z`).join(""), color, null);
    else g.path(`M${x + w * 0.3} ${y - 9}h${w * 1.2}v${h + 18}h-${w * 1.2}z`, dark, null);
    ctx.restore();
    g.line(d, INK, 2.2);
  };
  if (merchant) {
    mast(-18, -40);
    mast(14, -48);
    g.path("M33 6L16-38l22 38z", light, INK, 1.8);
    sail(-18, -34, 14, 34);
    sail(14, -42, 15, 40);
    g.path("M14-48q8-4 14 0l-4 3 4 4q-7-3-14 0z", color, INK, 1.4);
  } else {
    mast(-4, -48);
    g.path("M34 6L2-42 40 2z", "#fbf4df", INK, 1.8);
    sail(-6, -38, 20, 38);
    g.path("M-4-52q9-4 16 0l-5 3 5 5q-8-4-16 0z", color, INK, 1.4);
  }
  g.path("M-42 2l12 1v7h44l10-7 20-3-13 26q-3 6-9 6h-44q-8 0-11-7z", "#9a6236", INK, 2.4);
  g.path("M-37 16h73l-3 6h-67z", merchant ? P.brass : P.ivory, INK, 1.2);
  if (merchant) g.path("M-26 10v-9h10v9zM-8 10V2h9v8z", "#c9a06a", INK, 1.5);
}

// Sprites -------------------------------------------------------------------

const cache = new Map();
const MAX_SPRITES = 500;

export function sprite(id, box, px, draw) {
  const qpx = spritePx(px), k = id + "|" + qpx;
  let img = cache.get(k);
  if (img) {
    cache.delete(k);
    cache.set(k, img);
    return img;
  }
  if (cache.size >= MAX_SPRITES) {
    const oldest = cache.keys().next().value;
    cache.delete(oldest);
  }
  cache.set(k, (img = layer(box, qpx, (c) => draw(c, qpx))));
  return img;
}
/** Each returns a canvas covering its box of art units at `px` device pixels per art unit. base: another plate, as { id, draw, planned? }. */
export const improvementSprite = (i, color, px, base) => {
  const grounded = !!base?.grounded;
  const v = grounded ? Math.floor(hash(i.q ?? 0, i.r ?? 0, 17) * 3) : 0;
  const status = grounded && i.status === "building" && i.rests ? "rests" : i.status;
  const tint = grounded && status !== "planned" && !(i.kind === "watchtower" && v === 1) ? "" : color;
  const lvl = status === "done" ? i.level : 1;
  return sprite(`${base?.id ?? ""}${i.kind}:${status}:${lvl}:${tint}:${v}`, PLATE, px, (c, qpx) => improvement(c, qpx, i.kind, status, i.level, color, base, v));
};
export const townSprite = (step, color, px) => sprite(`town${step}:${color}`, TOWN, px, (c, qpx) => town(c, qpx, step, color));
export const tokenSprite = (type, kind, color, px, rim) => {
  const glyph = glyphOf(type, kind);
  return sprite(`unit:${glyph}:${color}${rim ?? ""}`, TOKEN, px, (c, qpx) => medallion(c, qpx, glyph, color, rim));
};

export const shipSprite = (type, color, px) => sprite(`ship:${type === "trader"}:${color}`, SHIP, px, (c, qpx) => ship(c, qpx, type === "trader", color));

function icon(size, box, draw) {
  const dpr = Math.max(2, window.devicePixelRatio || 1), side = Math.max(box[2] - box[0], box[3] - box[1]);
  const c = makeCanvas(size * dpr), ctx = c.getContext("2d"), px = (size * dpr) / side;
  c.style.width = c.style.height = size + "px";
  ctx.setTransform(px, 0, 0, px, c.width / 2 - ((box[0] + box[2]) / 2) * px, c.height / 2 - ((box[1] + box[3]) / 2) * px);
  draw(ctx, px);
  return c;
}
export const kindIcon = (kind, size, color) =>
  icon(size, [-49, -49, 49, 51], (ctx, px) => improvement(ctx, px, kind, "done", 1, color));
/** A boat takes its cargo as kind: settler, scout or trader. */
export const unitIcon = (type, size, color, kind) =>
  type === "boat" ? icon(size, SHIP, (ctx, px) => ship(ctx, px, kind === "trader", color)) :
  icon(size, [-46, -46, 46, 48], (ctx, px) => medallion(ctx, px, glyphOf(type, kind), color));
