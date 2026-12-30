const KEY = 'schemalink_ai_times';
const KEPT = 5;
// Before any answer of this kind has been seen
const DEFAULT_SECONDS = 12;

const load = (): Record<string, number[]> => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
};

/** Remember how long an answer of the AI took. */
export const recordWait = (kind: string, seconds: number) => {
  const times = load();
  const earlier = Array.isArray(times[kind]) ? times[kind] : [];
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...times, [kind]: [...earlier, Math.round(seconds * 10) / 10].slice(-KEPT) }));
  } catch {
    // Without space, the bar uses the default time
  }
};

/** How long an answer of this kind usually takes, if some have been seen. */
export const usualWait = (kind: string): number | undefined => {
  const times = load()[kind];
  const known = Array.isArray(times) ? times.filter((time) => time > 0).sort((a, b) => a - b) : [];
  return known[Math.floor(known.length / 2)];
};

/** The part of the bar to fill: it slows down near the end, because nobody knows when the answer comes. */
export const waitProgress = (seconds: number, usual = DEFAULT_SECONDS) =>
  Math.min(0.95, 1 - Math.exp((-1.6 * seconds) / Math.max(usual, 1)));

export const isLate = (seconds: number, usual = DEFAULT_SECONDS) => seconds > Math.max(10, 2 * usual);
