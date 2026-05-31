/**
 * Fast display-width measurement — a drop-in for the `string-width` package on
 * the layout hot path.
 *
 * Profiling showed `string-width` dominating per-frame CPU: it is called once
 * per grapheme during paint/wrap, and each call strips ANSI and runs emoji +
 * East-Asian-width lookups even for plain ASCII. The overwhelming majority of
 * terminal-UI text is printable ASCII (each cell width 1), so we fast-path that
 * (width == length) and only delegate to the real measurer for strings with
 * non-ASCII content — memoizing short clusters, which recur heavily.
 *
 * The result is identical to `string-width` for every input; only the common
 * case is made cheap.
 */
import stringWidthLib from "string-width";

/** Memoized widths of short non-ASCII clusters/strings (bounded by the small set
 *  of distinct wide/emoji/combining clusters actually on screen). */
const cache = new Map<string, number>();

/** Display width of `s` in terminal columns. */
export function stringWidth(s: string): number {
  const n = s.length;
  // Pure printable-ASCII fast path: every code unit is one column.
  let ascii = true;
  for (let i = 0; i < n; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c >= 0x7f) {
      ascii = false;
      break;
    }
  }
  if (ascii) return n;

  let w = cache.get(s);
  if (w === undefined) {
    w = stringWidthLib(s);
    if (n <= 8) cache.set(s, w); // cache clusters/short runs; skip long lines
  }
  return w;
}
