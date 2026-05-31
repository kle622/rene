/**
 * `measureElement(node)` returns a box's computed `{ width, height }`. Real
 * dimensions come from the Yoga layout attached during the layout step; until
 * then this returns the last computed layout if present, else zeroes.
 */
import type { DOMElement } from "./dom.js";

export type Dimensions = { width: number; height: number };

export function measureElement(node: DOMElement): Dimensions {
  const yoga = node.yogaNode as
    | { getComputedWidth?: () => number; getComputedHeight?: () => number }
    | undefined;
  return {
    width: yoga?.getComputedWidth?.() ?? 0,
    height: yoga?.getComputedHeight?.() ?? 0,
  };
}
