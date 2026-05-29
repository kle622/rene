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

const DEFAULT_CAPS: Caps = { synchronizedOutput: true };

/**
 * A streaming terminal renderer.
 *
 * Models an append-only scrollback transcript plus a pinned live region.
 * `flush()` returns the bytes to write to the terminal to realize all pending
 * changes since the last flush.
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
}

export default Rene;
