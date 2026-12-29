import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "./public/vendor/three.js";
import { Camera } from "./public/strategic/camera.js";
import { knownFrame } from "./public/map-overview.js";
import { ART, spritePx } from "./public/strategic/ink.js";
import { createCamera } from "./public/view3d/camera.js";
import { BOTTOM, COLS, HEIGHT, LEFT, NORTH, ROWS, TOP, WEST, WIDTH, center, key, nearX } from "./public/world.js";

const start = { q: WEST, r: 0 };

function make3DCamera(w, h) {
  const noop = () => {};
  const prevAdd = globalThis.addEventListener, prevRem = globalThis.removeEventListener;
  globalThis.addEventListener = noop;
  globalThis.removeEventListener = noop;
  const el = { addEventListener: noop, removeEventListener: noop, getBoundingClientRect: () => ({ left: 0, top: 0, width: w, height: h }) };
  const eye = createCamera(el, { calm: true, onClick: noop, onCommand: noop, onHover: noop });
  eye.resize(w, h);
  const projectY = (x, y) => {
    const v = new THREE.Vector3(nearX(x, eye.view.x), 0.12, y).project(eye.camera);
    return (1 - v.y) * h / 2;
  };
  const cleanup = () => {
    eye.destroy();
    globalThis.addEventListener = prevAdd;
    globalThis.removeEventListener = prevRem;
  };
  return { eye, projectY, cleanup };
}

test("fitting known land keeps both sides of the wrap in view", () => {
  const explored = [key(WEST + 2, 0), key(WEST + COLS - 3, 0), key(WEST, 10)];
  const camera = new Camera(start, () => true);
  camera.resize(402, 874);
  camera.overview = knownFrame(explored, start);
  camera.fitWorld(LEFT, 112);
  for (const [q, r] of [[WEST + 2, 0], [WEST + COLS - 3, 0], [WEST, 10]]) {
    const { x, y } = center(q, r);
    assert.ok(Math.abs(nearX(x, camera.x) - camera.x) * camera.scale < 160);
    assert.ok(Math.abs(y - camera.y) * camera.scale < 300);
  }
  assert.ok(camera.span < WIDTH / 3);
  const span = camera.span;
  camera.zoomTo(2);
  assert.equal(camera.span, span);
  camera.overview = null;
  camera.fitWorld(LEFT, 112);
  assert.equal(camera.span, WIDTH);
});

test("a newly charted region can make the overview wider", () => {
  const camera = new Camera(start, () => true);
  camera.resize(1440, 900);
  camera.overview = knownFrame([], start);
  camera.fitWorld(LEFT, 50);
  const startView = camera.get();
  assert.ok(Math.abs(nearX(startView.x, LEFT) - LEFT) < 1e-8);
  camera.overview = knownFrame([key(WEST, 0), key(WEST + 41, 12)], start);
  camera.fitWorld(LEFT, 50);
  assert.ok(camera.span > startView.span * 2);
  assert.ok(camera.span < WIDTH);
});

test("3D Mist explored-area fit leaves room for the header even at MAX_SPAN, without changing Today", () => {
  // Full world explored hits MAX_SPAN on 1920x1080 with a 56px header
  const full = [key(WEST, NORTH), key(WEST + Math.floor(COLS / 2), NORTH + ROWS - 1)];
  const desktop = make3DCamera(1920, 1080);
  try {
    desktop.eye.limitTo(knownFrame(full, start));
    desktop.eye.fitWorld(LEFT, 56);
    assert.equal(desktop.eye.view.span, WIDTH);
    const northPy = desktop.projectY(desktop.eye.view.x, TOP);
    const southPy = desktop.projectY(desktop.eye.view.x, BOTTOM);
    assert.ok(northPy >= 56, `1920x1080 Mist north edge ${northPy.toFixed(1)}px must clear 56px header`);
    assert.ok(southPy <= 1080, `1920x1080 Mist south edge ${southPy.toFixed(1)}px must stay in viewport`);

    // Today (no overview) keeps exact centered world overview without shifting y
    desktop.eye.limitTo(null);
    desktop.eye.fitWorld(LEFT, 56);
    assert.equal(desktop.eye.view.span, WIDTH);
    assert.equal(desktop.eye.view.y, TOP + HEIGHT / 2);
  } finally {
    desktop.cleanup();
  }

  // Phone 402x874 with 112px header, both partial explored and full world
  const phone = make3DCamera(402, 874);
  try {
    const partial = [key(WEST, -14), key(WEST + 12, 16)];
    const frame = knownFrame(partial, start);
    phone.eye.limitTo(frame);
    phone.eye.fitWorld(LEFT, 112);
    const partialNorth = phone.projectY(frame.x, frame.y - frame.h / 2);
    const partialSouth = phone.projectY(frame.x, frame.y + frame.h / 2);
    assert.ok(partialNorth >= 112, `phone partial Mist north ${partialNorth.toFixed(1)}px must clear 112px header`);
    assert.ok(partialSouth <= 874, `phone partial Mist south ${partialSouth.toFixed(1)}px must stay in viewport`);

    phone.eye.limitTo(knownFrame(full, start));
    phone.eye.fitWorld(LEFT, 112);
    const fullNorth = phone.projectY(phone.eye.view.x, TOP);
    assert.ok(fullNorth >= 112, `phone full Mist north ${fullNorth.toFixed(1)}px must clear 112px header`);
  } finally {
    phone.cleanup();
  }
});

test("sprite raster density stays bounded and decoupled from held terrain LOD during pinch zoom", () => {
  // Simulate 402px DPR2 phone: zoomed deep in (css=170), then pinched out to far overview (css=7)
  // Previously grain(ts) used held sheet.resolution (~591) * ts (~1.9) / ART (~19.5) -> >2600px+ bitmaps.
  const dpr = 2, townW = 136, townH = 146;
  const spans = [402 / 170, 5, 8.4, 16, 30, 59];
  const buckets = new Set();
  for (const span of spans) {
    const css = 402 / span, scale = css * dpr;
    const ts = Math.max(0.98, 20 / (1.5 * css));
    const px = spritePx((scale * ts) / ART);
    buckets.add(px);
    assert.ok(Math.ceil(townW * px) <= 816, `town width ${Math.ceil(townW * px)} exceeds safe bound at span=${span}`);
    assert.ok(Math.ceil(townH * px) <= 876, `town height ${Math.ceil(townH * px)} exceeds safe bound at span=${span}`);
    if (span >= 8.4) {
      assert.ok(Math.ceil(townW * px) <= 320, `phone near/far town width ${Math.ceil(townW * px)} too large at span=${span}`);
    }
  }
  assert.ok(buckets.size <= 6, `too many quantization buckets across phone zoom range: ${buckets.size}`);
});
