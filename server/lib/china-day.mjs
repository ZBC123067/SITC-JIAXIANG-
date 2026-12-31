// The pages and the server agree on which day it is: the date in China, whatever time zone the computer is set to.
import "../../assets/rate-engine.js";

export const { chinaDay } = globalThis.SitcRates;

// The clock in China, as 2026-12-28 09:30 or, with seconds, 2026-12-28 09:30:05. Empty for a text that is no time.
export function chinaTime(time = Date.now(), seconds = false) {
  const at = new Date(time).getTime() + 8 * 3600e3;
  return Number.isFinite(at) ? new Date(at).toISOString().slice(0, seconds ? 19 : 16).replace("T", " ") : "";
}
