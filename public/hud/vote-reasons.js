// Why the player marked a card up or down. The page offers these, the server takes no others, and agents read them.
export const REASONS = {
  up: { easy: "Easy to decide", clear: "Clear", short: "Just enough", useful: "Good to know" },
  down: { unneeded: "Didn't need me", unclear: "Unclear", long: "Too long", answered: "Already answered", missing: "Something missing" },
};
export const reasonsFor = (mark) => REASONS[mark > 0 ? "up" : "down"];
export const MAX_WORDS = 300;
