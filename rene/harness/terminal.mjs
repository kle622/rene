// A headless terminal emulator: applies a byte stream (the escape sequences a
// renderer emits) and maintains the visible screen as a grid of cells. This is
// the ground truth the harness diffs against — both Rene's flush() output and
// Ink's stdout are fed through it and compared by resulting grid.
//
// It models a fixed viewport of exactly `rows` lines (what a real terminal
// shows); lines scrolled off the top are dropped, since they are no longer
// visible. Width is measured with `string-width` — the same library Ink uses —
// so the harness holds Rene to the ecosystem's notion of display width.

import stringWidth from "string-width";

const SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });

/** A blank cell. */
function blank() {
  return { text: "", width: 1 };
}

/** A fresh blank row of `cols` cells. */
function blankRow(cols) {
  return Array.from({ length: cols }, blank);
}

export class Terminal {
  constructor(cols, rows) {
    this.cols = cols;
    this.rows = rows;
    this.lines = Array.from({ length: rows }, () => blankRow(cols));
    this.row = 0;
    this.col = 0;
  }

  resize(cols, rows) {
    // Match Rene's resize contract: the next frame fully repaints (it sends
    // 2J+H), so just reshape to blank at the new size.
    this.cols = cols;
    this.rows = rows;
    this.lines = Array.from({ length: rows }, () => blankRow(cols));
    this.row = 0;
    this.col = 0;
  }

  /** The visible grid as rows of `{ text, width }`, normalized to `cols`. */
  viewport() {
    return this.lines.map((line) => line.slice(0, this.cols).map((c) => ({ text: c.text, width: c.width })));
  }

  /** Visible text of each row (blanks contribute nothing), right-trimmed. */
  rowTexts() {
    return this.lines.map((line) =>
      line
        .map((c) => c.text)
        .join("")
        .replace(/\s+$/u, ""),
    );
  }

  // --- cursor / scroll primitives ---

  _carriageReturn() {
    this.col = 0;
  }

  _lineFeed() {
    if (this.row < this.rows - 1) {
      this.row += 1;
    } else {
      // At the bottom: scroll the top line into (invisible) history.
      this.lines.shift();
      this.lines.push(blankRow(this.cols));
    }
  }

  _wrap() {
    this._carriageReturn();
    this._lineFeed();
  }

  _up(n) {
    this.row = Math.max(0, this.row - n);
  }

  _down(n) {
    this.row = Math.min(this.rows - 1, this.row + n);
  }

  _setCol(c) {
    this.col = Math.max(0, Math.min(this.cols - 1, c));
  }

  _eraseToEol() {
    for (let c = this.col; c < this.cols; c += 1) this.lines[this.row][c] = blank();
  }

  _eraseLineAll() {
    for (let c = 0; c < this.cols; c += 1) this.lines[this.row][c] = blank();
  }

  _eraseBelow() {
    this._eraseToEol();
    for (let r = this.row + 1; r < this.rows; r += 1) this.lines[r] = blankRow(this.cols);
  }

  _eraseAll() {
    for (let r = 0; r < this.rows; r += 1) this.lines[r] = blankRow(this.cols);
  }

  _printGrapheme(g) {
    const w = stringWidth(g);
    if (w === 0) return; // zero-width: fold is a no-op at the cell level here
    if (this.col + w > this.cols) this._wrap();
    this.lines[this.row][this.col] = { text: g, width: w };
    for (let k = 1; k < w; k += 1) {
      if (this.col + k < this.cols) this.lines[this.row][this.col + k] = { text: "", width: 0 };
    }
    this.col += w;
  }

  _printRun(run) {
    for (const { segment } of SEGMENTER.segment(run)) {
      this._printGrapheme(segment);
    }
  }

  // --- byte stream ---

  /** Apply a chunk of output bytes (Buffer or string). */
  write(bytes) {
    const s = typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("utf8");
    let i = 0;
    let runStart = -1;
    const flushRun = (end) => {
      if (runStart >= 0) {
        this._printRun(s.slice(runStart, end));
        runStart = -1;
      }
    };
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\x1b") {
        flushRun(i);
        i = this._handleEscape(s, i);
      } else if (ch === "\r") {
        flushRun(i);
        this._carriageReturn();
        i += 1;
      } else if (ch === "\n") {
        // Emulate the tty's ONLCR translation (newline -> CR+LF) that cooked
        // output relies on. Ink emits bare "\n" between rows; a real terminal
        // receives "\r\n". (Rene emits explicit "\r\n"; the extra CR is a
        // harmless no-op.)
        flushRun(i);
        this._carriageReturn();
        this._lineFeed();
        i += 1;
      } else if (ch === "\b") {
        flushRun(i);
        this.col = Math.max(0, this.col - 1);
        i += 1;
      } else if (ch === "\t") {
        flushRun(i);
        this._setCol(Math.min(this.cols - 1, (Math.floor(this.col / 8) + 1) * 8));
        i += 1;
      } else {
        if (runStart < 0) runStart = i;
        i += 1;
      }
    }
    flushRun(s.length);
  }

  /** Parse and dispatch one escape sequence starting at `start`; return next i. */
  _handleEscape(s, start) {
    // OSC (ESC ]) — e.g. window-title sequences conpty emits. Consume up to a
    // BEL or an ST (ESC \\) terminator without rendering anything.
    if (s[start + 1] === "]") {
      let j = start + 2;
      while (j < s.length && s[j] !== "\x07" && !(s[j] === "\x1b" && s[j + 1] === "\\")) {
        j += 1;
      }
      if (s[j] === "\x07") return j + 1;
      if (s[j] === "\x1b") return j + 2;
      return j;
    }
    if (s[start + 1] !== "[") {
      // Non-CSI escape: skip ESC and the following byte (best-effort).
      return start + 2;
    }
    let i = start + 2;
    let params = "";
    let priv = "";
    while (i < s.length) {
      const ch = s[i];
      if (ch === "?") {
        priv = "?";
        i += 1;
      } else if ((ch >= "0" && ch <= "9") || ch === ";") {
        params += ch;
        i += 1;
      } else {
        break;
      }
    }
    const final = s[i];
    i += 1; // consume final byte
    const args = params.length ? params.split(";").map((p) => (p === "" ? undefined : Number(p))) : [];
    const arg0 = args[0];
    this._dispatchCsi(priv, final, args, arg0);
    return i;
  }

  _dispatchCsi(priv, final, args, arg0) {
    if (priv === "?") {
      // DEC private modes (synchronized output 2026, cursor visibility 25, ...):
      // no effect on the resulting grid.
      return;
    }
    switch (final) {
      case "A":
        this._up(arg0 ?? 1);
        break;
      case "B":
        this._down(arg0 ?? 1);
        break;
      case "C":
        this._setCol(this.col + (arg0 ?? 1));
        break;
      case "D":
        this._setCol(this.col - (arg0 ?? 1));
        break;
      case "G":
        this._setCol((arg0 ?? 1) - 1);
        break;
      case "H":
      case "f": {
        const r = (args[0] ?? 1) - 1;
        const c = (args[1] ?? 1) - 1;
        this.row = Math.max(0, Math.min(this.rows - 1, r));
        this._setCol(c);
        break;
      }
      case "J":
        if ((arg0 ?? 0) === 0) this._eraseBelow();
        else if (arg0 === 2 || arg0 === 3) this._eraseAll();
        break;
      case "K":
        if ((arg0 ?? 0) === 0) this._eraseToEol();
        else if (arg0 === 2) this._eraseLineAll();
        break;
      case "m":
        // SGR: styling is not yet reflected in the cell grid (Rene does not
        // emit SGR yet). Consume and ignore.
        break;
      default:
        // Unhandled sequence: ignore.
        break;
    }
  }
}

/** Compare two viewport grids by visible text + width. Returns null if equal,
 *  else a human-readable description of the first difference. */
export function diffGrids(a, b) {
  if (a.length !== b.length) return `row count ${a.length} vs ${b.length}`;
  for (let r = 0; r < a.length; r += 1) {
    const ra = a[r];
    const rb = b[r];
    const w = Math.max(ra.length, rb.length);
    for (let c = 0; c < w; c += 1) {
      const ca = ra[c] ?? blank();
      const cb = rb[c] ?? blank();
      const ta = ca.text === "" ? " " : ca.text;
      const tb = cb.text === "" ? " " : cb.text;
      if (ta !== tb || ca.width !== cb.width) {
        return `row ${r} col ${c}: ${JSON.stringify(ca)} vs ${JSON.stringify(cb)}`;
      }
    }
  }
  return null;
}
