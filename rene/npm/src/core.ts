/**
 * Low-level binding to the Rene streaming render core (the Rust `rene` crate).
 *
 * This is the performance backend, not the public API. The Ink-compatible
 * surface in `index.ts` drives this: `<Static>` output is `append`ed to the
 * scrollback transcript, the dynamic frame is `setLive`d, and `flush()` returns
 * the minimal escape bytes to write to the terminal. Exposed at the `rene/core`
 * subpath for the harness and advanced use.
 *
 * The package is ESM; the napi addon is CommonJS (`binding.cjs`), so it is
 * loaded via `createRequire` and typed locally here.
 */
import { createRequire } from "node:module";

/** Terminal capabilities advertised at construction time. */
export interface Caps {
  /** Terminal understands DEC mode 2026 synchronized output. */
  synchronizedOutput: boolean;
}

/** One cell of the logical screen snapshot returned by {@link RenderCore.screen}. */
export interface ScreenCell {
  /** Visible text: a grapheme cluster, or empty for blanks and wide-glyph continuations. */
  text: string;
  /** Columns the cell occupies: 1 normally, 2 for a wide lead cell, 0 for a continuation. */
  width: number;
}

interface NativeRene {
  readonly width: number;
  readonly height: number;
  append(content: string): void;
  setLive(content: string): void;
  setLiveCells(
    text: Buffer,
    glyphOffsets: Uint32Array,
    rowLengths: Uint16Array,
    styleTable: string[],
    styleIndex: Uint16Array,
  ): void;
  resize(width: number, height: number): void;
  flush(): Buffer;
  screen(): ScreenCell[][];
}

interface NativeReneCtor {
  new (width: number, height: number, caps: Caps): NativeRene;
}

const require = createRequire(import.meta.url);
const { Rene: NativeReneClass } = require("../binding.cjs") as { Rene: NativeReneCtor };

const DEFAULT_CAPS: Caps = { synchronizedOutput: true };

/** The streaming render core: append-only transcript + diffed pinned live region. */
export class RenderCore {
  private readonly native: NativeRene;

  constructor(width: number, height: number, caps: Caps = DEFAULT_CAPS) {
    this.native = new NativeReneClass(width, height, {
      synchronizedOutput: caps.synchronizedOutput,
    });
  }

  get width(): number {
    return this.native.width;
  }

  get height(): number {
    return this.native.height;
  }

  /** Append content to the scrollback transcript (write-once, scrolls into history). */
  append(content: string): void {
    this.native.append(content);
  }

  /** Replace the pinned live region (re-rendered each frame). */
  setLive(content: string): void {
    this.native.setLive(content);
  }

  /** Replace the pinned live region with prebuilt, pre-segmented cells (the
   *  structured path — see {@link LiveCells} in `layout.ts`). The core skips the
   *  grapheme segmentation and SGR re-parse that {@link setLive} incurs. */
  setLiveCells(
    text: Buffer,
    glyphOffsets: Uint32Array,
    rowLengths: Uint16Array,
    styleTable: string[],
    styleIndex: Uint16Array,
  ): void {
    this.native.setLiveCells(text, glyphOffsets, rowLengths, styleTable, styleIndex);
  }

  /** Resize the viewport. */
  resize(width: number, height: number): void {
    this.native.resize(width, height);
  }

  /** The minimal escape bytes to write to the terminal since the last flush. */
  flush(): Buffer {
    return this.native.flush();
  }

  /** The intended logical cell grid (the visible viewport), for testing. */
  screen(): ScreenCell[][] {
    return this.native.screen();
  }
}
