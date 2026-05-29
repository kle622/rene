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

/** SGR codes for a foreground (`bg=false`) or background (`bg=true`) color. */
function colorCodes(color: string, bg: boolean): number[] {
  const named = NAMED[color];
  if (named !== undefined) {
    if (named < 8) return [(bg ? 40 : 30) + named];
    return [(bg ? 100 : 90) + (named - 8)];
  }
  const rgb = parseRgb(color);
  if (rgb) {
    return [bg ? 48 : 38, 2, rgb[0], rgb[1], rgb[2]];
  }
  return [];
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
