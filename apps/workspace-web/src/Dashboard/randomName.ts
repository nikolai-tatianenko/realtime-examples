const ADJECTIVES = [
  "Bright",
  "Quiet",
  "Swift",
  "Golden",
  "Lucky",
  "Bold",
  "Calm",
  "Clever",
  "Eager",
  "Gentle",
  "Brave",
  "Sunny",
];
const NOUNS = [
  "Falcon",
  "Harbor",
  "Maple",
  "Comet",
  "Meadow",
  "Lantern",
  "River",
  "Summit",
  "Orchard",
  "Compass",
  "Beacon",
  "Willow",
];

/**
 * Suggests a workspace name such as "Bright Harbor". Never call it during render: the value differs on the server and
 * in the browser, so choose it after mount or in an event handler.
 * @param random - source of numbers in [0, 1); injectable so tests are deterministic
 */
export function randomWorkspaceName(random: () => number = Math.random): string {
  const pick = (words: readonly string[]) => words[Math.min(words.length - 1, Math.floor(random() * words.length))];
  return `${pick(ADJECTIVES)} ${pick(NOUNS)}`;
}
