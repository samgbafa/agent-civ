// Every miniature on the 3D map, modelled in code. Copies share buffers and
// materials, so callers never dispose what these functions return.
import { clock } from "./models/kit.js";

export { buildTown } from "./models/town.js";
export { buildCityState } from "./models/city-state.js";
export { buildImprovement } from "./models/improvements.js";
export { buildUnit } from "./models/units.js";

const STILL = {};

/** Moves one model's parts. Flags, smoke, fire and sails follow the same clock on the GPU. */
export function animateModel(object, timeSeconds, { moving = false, status = "" } = STILL) {
  clock.value = timeSeconds;
  const model = object.userData.model;
  const t = timeSeconds + model.phase;
  model.gait += ((moving ? 1 : 0) - model.gait) * 0.15;
  const { rig, gait } = model;
  const working = status === "working" && !moving, waiting = status === "waiting" && !moving;

  if (rig) {
    const step = Math.sin(t * 9);
    rig.position.y = gait * 0.012 * Math.abs(step) + (working ? 0.004 * Math.abs(Math.sin(t * 3.2)) : 0);
    rig.rotation.z = gait * 0.025 * step;
  } else if (model.afloat) {
    object.children[0].rotation.set(Math.sin(t * 1.3) * 0.035, 0, Math.sin(t * 1.7) * 0.06);
    object.children[0].position.y = Math.sin(t * 1.9) * 0.008;
  }
  for (const part of model.parts) {
    const r = part.mesh.rotation;
    switch (part.motion) {
      case "spin": r.z = part.z + timeSeconds * part.speed; break;
      case "crane": r.y = part.y + Math.sin(t * 0.35) * 0.7 + 0.3; break;
      case "leg": r.x = Math.sin(t * 9 + (part.side > 0 ? 0 : Math.PI)) * 0.55 * gait; break;
      case "wheel": if (moving) r.x = t * 5; break;
      case "staff": r.x = Math.sin(t * 4.5) * 0.18 * gait; break;
      case "tool":
        // Lift slowly, strike fast.
        if (working) {
          const beat = (t * 1.1) % 1;
          r.x = beat < 0.7 ? -0.75 - 1.5 * (beat / 0.7) : -2.25 + 1.5 * ((beat - 0.7) / 0.3) ** 2;
        } else r.x = -1.3 + Math.sin(t * 9) * 0.35 * gait;
        break;
      case "hand":
        r.x = waiting ? -2.9 : working ? -0.5 : Math.sin(t * 9 + Math.PI) * 0.45 * gait;
        r.z = waiting ? -0.25 + Math.sin(t * 5) * 0.25 : 0;
        break;
    }
  }
}
