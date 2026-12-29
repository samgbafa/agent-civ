// The look of the app on this device. <html> has it as data-look and data-mode, for the styles. What is drawn on a canvas asks here.
//   look()                { id: "today" | "mist", mode: "light" | "dark" }
//   onLook(fn)            calls fn with that after each change. Returns a function that stops it
//   setLook({ id, mode }) either one, or both. mode can also be "device": then it follows the device
//   chosenLook()          what was chosen, with "device" as it is
import "./look-first.js";

export const { look, onLook, setLook, chosenLook } = globalThis.civLook;
