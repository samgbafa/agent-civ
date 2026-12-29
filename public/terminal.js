import { copy, h } from "./hud/dom.js";
import { address, parse } from "./hud/route.js";
import { call, terminalLink } from "./terminal-link.js";
import { fitTerminalSize } from "./terminal-size.js";
import { watch } from "./hud/usage.js";

const $ = (id) => document.getElementById(id);
const main = $("terminals"), screen = $("screen"), directory = $("directory"), status = $("status"), back = $("back"), actions = $("actions"), keys = $("keys");
const heading = document.querySelector("h1"), folder = $("folder");
const prompt = $("prompt"), field = prompt.querySelector("textarea"), label = $("prompt-label");
const search = new URLSearchParams(location.search), town = search.get("town"), there = parse(search.get("back") ?? "");
const mapLink = "/" + (address(there) || "#map");
const mapLabel = there.view === "map" ? "Map" : town && there.page === "about" ? "Town" : "Governors";
let shown, link, display, observer, listRequest;
const button = (text, onclick, props) => h("button", { type: "button", onclick, ...props }, text);
const signIn = () => button("Sign in", () => location.reload());
function state(text, down = false, uncertain = false) {
  status.textContent = text + (uncertain ? " · Last input may not have arrived. It won’t be resent." : "");
  status.toggleAttribute("data-down", down);
}
function ask({ title, intro, action, fieldName, max }) {
  $("prompt-title").textContent = title;
  $("prompt-intro").textContent = intro;
  $("prompt-go").textContent = action;
  label.firstElementChild.textContent = fieldName ?? "";
  label.hidden = !fieldName;
  field.value = "";
  if (max) field.maxLength = max; else field.removeAttribute("maxlength");
  field.rows = max ? 1 : 4;
  prompt.returnValue = "";
  prompt.showModal();
  return new Promise((resolve) => {
    prompt.onclose = () => {
      const answer = prompt.returnValue === "go" ? fieldName ? field.value : true : null;
      field.value = "";
      resolve(answer);
    };
  });
}
function unload() {
  if (prompt.open) prompt.close();
  observer?.disconnect();
  listRequest?.abort();
  link?.close();
  link = null;
  display?.term.dispose();
  display = null;
  keys.replaceChildren();
}
function scope(all) { history.replaceState({ all }, ""); render(); }
function open(row) {
  history.pushState({ all: history.state?.all, terminal: row.id }, "");
  render(row);
}
function name(row) {
  heading.textContent = heading.title = row.name;
  folder.textContent = folder.title = row.cwd;
}
async function list(view) {
  state("Finding terminals…");
  const request = listRequest = new AbortController();
  try {
    const { rows, cwd, canCreate } = await (await call("", { town: view.town },
      AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]))).json();
    if (shown !== view) return;
    folder.textContent = cwd ?? "All folders";
    if (town) actions.append(button(view.town ? "All" : "This town", () => scope(!!view.town)));
    if (canCreate) {
      const create = button("New terminal", async () => {
        const name = await ask({ title: "New terminal", intro: `Start a shell in ${cwd}.`, action: "Start shell", fieldName: "Name (optional)", max: 80 });
        if (name === null || shown !== view) return;
        create.disabled = true;
        try {
          const row = await (await call("/create", { town: view.town, name }, AbortSignal.timeout(15_000))).json();
          if (shown === view) open(row);
        } catch (error) {
          if (shown === view) state(error.message, true);
        } finally { create.disabled = false; }
      }, { class: "main" });
      actions.prepend(create);
    }
    actions.append(button("Refresh", () => render()));
    state(rows.length ? "" : view.town ? "There are no terminals in this town yet." : "Paseo has no terminals open.");
    directory.append(h("ul", null, rows.map((row) => h("li", null,
      button([h("bdi", null, row.name), h("small", null, h("bdi", null, row.cwd))], () => open(row))))));
  } catch (error) {
    if (shown !== view) return;
    state(request.signal.aborted ? "" : error.name === "TimeoutError" ? "Paseo did not answer the terminal request." : error.message, true);
    if (error.status === 401) actions.append(signIn());
    else if (error.status !== 403) actions.append(button("Retry", () => render()));
  }
}
function controls(view, display) {
  const { term, paste } = display;
  let control = false;
  function ctrl(next) {
    control = next;
    modifier.setAttribute("aria-pressed", String(next));
  }
  const modifier = button("Ctrl", () => { ctrl(!control); term.focus(); }, { class: "touch-key", "aria-pressed": "false" });
  const send = (data) => {
    if (term.options.disableStdin) return;
    if (control) {
      ctrl(false);
      if (/^[a-z@[\\\]^_]$/i.test(data)) data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
      else if (data === " ") data = "\0";
      else if (data === "?") data = "\x7f";
      else if (/^\x1b(?:O|\[)[ABCD]$/.test(data)) data = `\x1b[1;5${data.at(-1)}`;
    }
    term.scrollToBottom();
    link?.input(data);
  };
  const key = (label, bytes, aria) => button(label, () => { send(typeof bytes === "function" ? bytes() : bytes); term.focus(); },
    { class: "touch-key", "aria-label": aria });
  const arrow = (label, letter, aria) => key(label, () => `\x1b${term.modes.applicationCursorKeysMode ? "O" : "["}${letter}`, aria);
  const clip = button("Paste", async () => {
    let text;
    try { text = await navigator.clipboard.readText(); }
    catch {
      if (shown !== view || term.options.disableStdin) return;
      text = await ask({ title: "Paste into terminal", intro: "Paste text into the box, then send it to the shell.", action: "Paste into shell", fieldName: "Text" });
    }
    if (shown === view && text && !term.options.disableStdin) { ctrl(false); paste(text); term.focus(); }
  });
  const copyText = button("Copy", async () => {
    const text = term.getSelection();
    if (text) await copy(text);
  }, { disabled: true });
  term.onSelectionChange(() => { copyText.disabled = !term.hasSelection(); });
  keys.append(key("Esc", "\x1b", "Escape"), key("Tab", "\t"), modifier,
    arrow("←", "D", "Left arrow"), arrow("↑", "A", "Up arrow"), arrow("↓", "B", "Down arrow"), arrow("→", "C", "Right arrow"),
    ...["|", "/", "~", "-"].map((c) => key(c, c)), copyText, clip,
    button("Type", () => term.focus(), { class: "touch-key", "aria-label": "Show keyboard" }));
  // Tapping a key must not blur the IME textarea or dismiss the software keyboard.
  for (const el of keys.children) el.onpointerdown = (event) => event.preventDefault();
  const close = button("Close shell", async () => {
    if (!await ask({ title: "Close this terminal?", intro: "Closing it in Paseo stops anything running in it. To leave it running, go back instead.", action: "Close shell" }) || shown !== view) return;
    close.disabled = true;
    try {
      await link.end();
      if (shown === view) history.back();
    } catch (error) {
      if (shown === view) {
        close.disabled = term.options.disableStdin;
        state(error.message, true);
      }
    }
  }, { class: "end", disabled: true });
  actions.replaceChildren(close);
  return { send, enabled(up) {
    term.options.disableStdin = !up;
    for (const key of keys.children) if (key !== copyText) key.disabled = !up;
    close.disabled = !up;
    if (!up) ctrl(false);
  } };
}
async function render(known) {
  unload();
  const id = history.state?.terminal;
  const view = shown = { town: history.state?.all ? null : town };
  main.classList.toggle("directory-view", !id);
  heading.textContent = "Terminals";
  heading.title = folder.title = folder.textContent = "";
  directory.hidden = !!id;
  directory.replaceChildren();
  screen.hidden = keys.hidden = !id;
  actions.replaceChildren();
  back.textContent = "‹ " + (id ? "Terminals" : mapLabel);
  back.href = id ? location.pathname + location.search : mapLink;
  if (!id) return list(view);
  if (known) name(known);
  state("Opening terminal…");
  try {
    const { emulator } = await import("./terminal-emulator.js");
    if (shown !== view) return;
    let keyboard;
    const instance = await emulator(screen, (data) => keyboard?.send(data), (text) => link?.acceptPaste(text));
    if (shown !== view) return instance.term.dispose();
    display = instance;
    const { term, fit } = display;
    keyboard = controls(view, display);
    keyboard.enabled(false);
    let previous;
    const measure = () => fitTerminalSize(fit.proposeDimensions() ?? { rows: term.rows, cols: term.cols });
    link = terminalLink(id, {
      size() {
        const size = measure();
        term.resize(size.cols, size.rows);
        previous = `${size.rows}x${size.cols}`;
        return size;
      },
      opened: name,
      reset({ rows, cols }) { term.reset(); term.resize(cols, rows); },
      output: (text) => new Promise((resolve) => term.write(text, resolve)),
      // Let the browser settle the resized scroll area before following the live cursor.
      async restored() {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (shown === view && !document.hidden) term.scrollToBottom();
      },
      state(text, down, uncertain) {
        state(text, down, uncertain);
        keyboard.enabled(!down);
        if (text.startsWith("Sign in")) {
          if (prompt.open) prompt.close();
          term.reset();
          actions.replaceChildren(signIn());
        }
      },
    });
    term.textarea.addEventListener("focus", () => link?.fit(true));
    observer = new ResizeObserver(() => {
      const { rows, cols } = measure();
      if (previous !== `${rows}x${cols}`) link?.fit();
    });
    observer.observe(screen);
    link.connect();
  } catch { if (shown === view) state("The terminal display did not load. Reload this page to try again.", true); }
}
back.onclick = (event) => {
  if (history.state?.terminal) { event.preventDefault(); history.back(); }
};
function fitKeyboard() {
  const viewport = window.visualViewport;
  const height = viewport?.height ?? innerHeight;
  const short = height <= 220;
  main.style.height = `${height}px`;
  main.style.top = `${viewport?.offsetTop ?? 0}px`;
  // Safari's keyboard can shrink only the visual viewport, leaving media queries unchanged.
  main.classList.toggle("short-view", short);
  main.classList.toggle("keyboard-inset", short || (viewport?.scale === 1 && innerHeight - height > 80));
}
for (const event of ["resize", "scroll"]) window.visualViewport?.addEventListener(event, fitKeyboard);
window.addEventListener("resize", fitKeyboard);
fitKeyboard();
addEventListener("popstate", () => render());
watch({ screen: () => "terminal", allowed: () => true, taps: false }); // the server drops them when they are off
function putAway() {
  link?.suspend();
  if (prompt.open) prompt.close();
  display?.term.reset();
}
addEventListener("pagehide", putAway);
addEventListener("pageshow", () => link?.connect());
addEventListener("online", () => link?.connect());
document.addEventListener("visibilitychange", () => document.hidden ? putAway() : link?.connect());
render();
