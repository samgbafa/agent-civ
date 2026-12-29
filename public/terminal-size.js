// The browser and the Paseo bridge must agree, including when a keyboard leaves almost no room.
const min = 2, max = 500;
const inRange = (n) => Number.isInteger(n) && n >= min && n <= max;
const clamp = (n) => Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : min;
export const terminalSize = ({ rows, cols }) => inRange(rows) && inRange(cols);
export function fitTerminalSize(size) {
  const rows = clamp(size.rows), cols = clamp(size.cols);
  return size.rows === rows && size.cols === cols ? size : { rows, cols };
}
