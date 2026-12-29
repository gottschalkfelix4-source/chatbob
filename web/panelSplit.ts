const preference = "bob.split";

// Keep legacy per-device choices. An automatic split follows the screen
// width again after a reset, even after moving to another display.
export function savedSplit() {
  try {
    const value = Number(localStorage.getItem(preference));
    if (Number.isFinite(value) && value > 0 && value < 100) return value;
  } catch {
    /* The current session also works without persistent storage. */
  }
}
export function storeSplit(value?: number) {
  try {
    if (value === undefined) localStorage.removeItem(preference);
    else localStorage.setItem(preference, String(value));
  } catch {
    /* Keep the in-memory setting. */
  }
}
export function panelSplit(width: number, ratio?: number) {
  // At least 459 px for the grid and 379 px for chat with a 7 px separator.
  const available = Math.max(900, width);
  const maxRatio = Math.min(72, Math.floor(100 - 38600 / available));
  const minRatio = Math.max(36, Math.ceil(45900 / available));
  const clamp = (n: number) => Math.max(minRatio, Math.min(maxRatio, n));
  const defaultRatio = clamp(Math.max(55, Math.round(100 - 77500 / available)));
  const portion = ratio === undefined ? defaultRatio : clamp(ratio);
  return { minRatio, maxRatio, portion, defaultRatio, clamp };
}
