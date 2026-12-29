// A conversation with a worker or a scout, in the map's panel. The one with a governor is in the view with the governors.
import { agentOf, game } from "./game.js";
import { h, live } from "./dom.js";
import { building, icon, unit as unitArt } from "./icons.js";
import { cmd, fault, head } from "./ui.js";
import { STATUS, waitsFor } from "./labels.js";
import { select } from "./orders.js";
import { conversation } from "./conversation.js";
import { sayDesk } from "./desk.js";
import { doing, stopping } from "./town.js";
import { doingOf } from "./advisors.js";

/** What an agent is doing now, above the box to write in, and how to stop it. */
export function nowLine(line, id, go) {
  const { agent, town, governs, unit, advisor, chancellor } = agentOf(id), held = agent.status === "held";
  const does = advisor ? doingOf(advisor) : unit || governs || chancellor || held ? doing({ agent, town: governs && town, chancellor }) : null, sign = held || agent.waits || agent.lost ? "hourglass" : advisor ? "search" : "hammer";
  const left = !does && waitsFor(agent);
  const text = does ?? (["working", "starting"].includes(agent.status) ? STATUS[unit ? "scout" : "worker"][agent.status] : agent.lost ? STATUS.worker.lost : left ? "Turn finished. " + left : null);
  live(line, [text, agent.status, !!go, game.rev], () => text && [
    go ? h("button", { type: "button", class: "does", "data-k": "now", title: text, onclick: go }, icon(sign, 16), h("span", null, text)) : h("p", { class: "does" }, icon(sign, 16), h("span", null, text)),
    stopping(agent), fault("stop:" + id),
  ]);
}

export function talkPanel({ id }, panel, closer) {
  const top = h("div"), now = h("div", { class: "now" }), said = conversation(id), desk = sayDesk(id, () => said.follow());
  panel.append(top, h("div", { class: "stage-of" }, said.body, said.jump), now, said.callout, desk.form);
  return {
    update() {
      const { agent, town, unit } = agentOf(id);
      const from = unit ? { type: "unit", id: unit.id } : { type: "town", id: town.id };
      live(top, [agent.title, agent.status, agent.provider, town?.name, town?.color], () => head({
        art: h("span", { class: "stamp" }, unit ? unitArt("scout", 54, unit.color) : building(agent.kind, 54, town.color)),
        written: !unit, title: unit ? "Your scout" : agent.title, sub: STATUS[unit ? "scout" : "worker"][agent.status] + ", " + agent.provider, color: (unit ?? town).color,
        tools: [cmd("back", null, () => select(from), { symbol: "back", cls: "square plain", title: unit ? "Back to the scout" : "Back to " + town.name }), closer()],
      }));
      nowLine(now, id);
      desk.update();
      said.update();
    },
    alive: () => agentOf(id),
    stop: said.stop,
  };
}
