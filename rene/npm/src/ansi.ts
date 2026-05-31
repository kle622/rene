/**
 * Map Text style props to an ANSI SGR open code. Output strings carry these
 * codes inline; the Rust core parses them back into per-cell styles and emits
 * minimal SGR on flush, so colors render correctly with byte-minimal output.
 *
 * Color model follows Ink/chalk: the 16 named colors (+ `*Bright` and
 * gray/grey), and `#rrggbb` / `rgb(r,g,b)` truecolor.
 */
import type { Styles } from "./styles.js";

const NAMED: Record<string, number> = {
  black: 0,
  red: 1,
  green: 2,
  yellow: 3,
  blue: 4,
  magenta: 5,
  cyan: 6,
  white: 7,
  gray: 8,
  grey: 8,
  blackBright: 8,
  redBright: 9,
  greenBright: 10,
  yellowBright: 11,
  blueBright: 12,
  magentaBright: 13,
  cyanBright: 14,
  whiteBright: 15,
};

function parseRgb(color: string): [number, number, number] | undefined {
  const hex = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
    ];
  }
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    const r = hex[1];
    const g = hex[2];
    const b = hex[3];
    return [Number.parseInt(r + r, 16), Number.parseInt(g + g, 16), Number.parseInt(b + b, 16)];
  }
  const m = hex.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
  if (m) {
    return [Number(m[1]) & 255, Number(m[2]) & 255, Number(m[3]) & 255];
  }
  return undefined;
}

// Active color depth in bits, matching `tty.WriteStream.getColorDepth()`:
// 24 = truecolor, 8 = 256-color, 4 = 16-color, 1 = monochrome. Colors are
// downsampled to fit, exactly as Ink/chalk do on color-limited terminals.
let colorDepth = 24;

/** Set the active color depth (e.g. from `stdout.getColorDepth()`). */
export function setColorDepth(bits: number): void {
  colorDepth = bits;
}

/** Map an 8-bit RGB channel to the 6-level (0..5) color cube axis. */
function to6(v: number): number {
  return v < 48 ? 0 : v < 115 ? 1 : Math.min(5, Math.round((v - 35) / 40));
}

/** Nearest xterm-256 palette index for an RGB triple. */
function rgbTo256(r: number, g: number, b: number): number {
  if (r === g && g === b) {
    if (r < 8) return 16;
    if (r > 248) return 231;
    return Math.round(((r - 8) / 247) * 24) + 232;
  }
  return 16 + 36 * to6(r) + 6 * to6(g) + to6(b);
}

/** Nearest of the 16 ANSI colors (0..15) for an RGB triple. */
function rgbTo16(r: number, g: number, b: number): number {
  const bright = Math.max(r, g, b) > 160 ? 8 : 0;
  const threshold = bright ? 100 : 70;
  const bit = (r > threshold ? 1 : 0) | (g > threshold ? 2 : 0) | (b > threshold ? 4 : 0);
  return bright + bit;
}

/** SGR codes for a foreground (`bg=false`) or background (`bg=true`) color,
 *  downsampled to the active color depth. */
function colorCodes(color: string, bg: boolean): number[] {
  if (colorDepth < 4) return []; // monochrome: no color

  const emit16 = (n: number): number[] =>
    n < 8 ? [(bg ? 40 : 30) + n] : [(bg ? 100 : 90) + (n - 8)];

  const named = NAMED[color];
  if (named !== undefined) {
    return emit16(named); // named colors are already in the 16-color set
  }
  const rgb = parseRgb(color);
  if (!rgb) return [];

  if (colorDepth >= 24) return [bg ? 48 : 38, 2, rgb[0], rgb[1], rgb[2]];
  if (colorDepth >= 8) return [bg ? 48 : 38, 5, rgbTo256(rgb[0], rgb[1], rgb[2])];
  return emit16(rgbTo16(rgb[0], rgb[1], rgb[2]));
}

/** Build the SGR open sequence for a style, or `""` if it is unstyled. */
export function styleToOpen(style: Styles): string {
  const codes: number[] = [];
  if (style.bold) codes.push(1);
  if (style.dimColor) codes.push(2);
  if (style.italic) codes.push(3);
  if (style.underline) codes.push(4);
  if (style.inverse) codes.push(7);
  if (style.strikethrough) codes.push(9);
  if (style.color) codes.push(...colorCodes(style.color, false));
  if (style.backgroundColor) codes.push(...colorCodes(style.backgroundColor, true));
  return codes.length > 0 ? String.fromCharCode(27) + "[" + codes.join(";") + "m" : "";
}
