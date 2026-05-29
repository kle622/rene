/**
 * Rene — streaming-first terminal renderer.
 *
 * This is the public TypeScript surface. It wraps the native addon (built by
 * napi-rs into `binding.js` + a platform `.node` file) and presents a stable,
 * documented API. Semantics mirror the Rust `rene` core exactly.
 */
import { Rene as NativeRene } from "./binding";

/** Terminal capabilities advertised at construction time. */
export interface Caps {
  /** Terminal understands DEC mode 2026 synchronized output. */
  synchronizedOutput: boolean;
}

/** One cell of the logical screen snapshot returned by {@link Rene.screen}. */
export interface ScreenCell {
  /**
   * Visible text: a grapheme cluster, or empty for blanks and for the trailing
   * column of a wide glyph.
   */
  text: string;
  /**
   * Columns the cell occupies: 1 normally, 2 for a wide lead cell, 0 for the
   * continuation column of a wide glyph.
   */
  width: number;
}

const DEFAULT_CAPS: Caps = { synchronizedOutput: true };

/**
 * A streaming terminal renderer.
 *
 * Models an append-only scrollback transcript plus a pinned live region.
 * `flush()` returns the bytes to write to the terminal to realize all pending
 * changes since the last flush; `screen()` returns the intended logical grid
 * for testing, independent of byte interpretation.
 */
export class Rene {
  private readonly native: NativeRene;

  constructor(width: number, height: number, caps: Caps = DEFAULT_CAPS) {
    this.native = new NativeRene(width, height, {
      synchronizedOutput: caps.synchronizedOutput,
    });
  }

  /** Current viewport width in columns. */
  get width(): number {
    return this.native.width;
  }

  /** Current viewport height in rows. */
  get height(): number {
    return this.native.height;
  }

  /** Append content to the scrollback transcript. */
  append(content: string): void {
    this.native.append(content);
  }

  /** Replace the pinned live region. */
  setLive(content: string): void {
    this.native.setLive(content);
  }

  /** Resize the viewport. */
  resize(width: number, height: number): void {
    this.native.resize(width, height);
  }

  /**
   * Produce the bytes to write to the terminal to realize all changes since the
   * last flush. Returns a Node `Buffer`.
   */
  flush(): Buffer {
    return this.native.flush();
  }

  /**
   * The renderer's intended logical cell grid (the visible viewport), one inner
   * array per row.
   */
  screen(): ScreenCell[][] {
    return this.native.screen();
  }
}

export default Rene;
