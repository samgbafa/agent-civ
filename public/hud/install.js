// The map as an app with its own window, on a computer. Only browsers that can install one hear of the manifest: on an iPhone the icon on the
// home screen does without, and a manifest would change where that begins and how it opens.
import { h } from "./dom.js";
import { demo } from "./game.js";

let offer = null; // what the browser gives when it would install the map
if (demo === null && "onbeforeinstallprompt" in globalThis) {
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e; });
  addEventListener("appinstalled", () => { offer = null; });
  document.head.append(h("link", { rel: "manifest", href: "/app.webmanifest" }));
}
/** A line for the devices window, or nothing where the browser does not offer it. */
export const installLine = () => offer && h("section", { class: "access-usage" }, h("h3", null, "As an app"), h("p", null, "The map can have its own window and icon on this device. It is the same map, with the same session."),
  h("div", null, h("button", { type: "button", class: "access-secondary", onclick: async (e) => {
    const box = e.currentTarget.closest("section");
    await offer?.prompt(); // the browser asks
    offer = null; // an offer counts once
    box.remove();
  } }, "Install…")));
