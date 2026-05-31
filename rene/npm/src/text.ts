/**
 * Text utilities shared by output and Yoga layout: squashing a text element's
 * descendants into a string (applying `<Transform>`), and wrapping text to a
 * column width using display width (so wide chars and clusters count correctly).
 */
import { stringWidth } from "./width.js";
import type { DOMNode } from "./dom.js";

const SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Concatenate the text of a text element's descendants, applying transforms. */
export function squashText(node: DOMNode, index = 0): string {
  if (node.nodeName === "#text") {
    return node.nodeValue;
  }
  let text = "";
  if (node.nodeName === "ink-text" || node.nodeName === "ink-virtual-text") {
    let childIndex = 0;
    for (const child of node.childNodes) {
      text += squashText(child, childIndex);
      childIndex += 1;
    }
  }
  if (typeof node.internal_transform === "function") {
    text = node.internal_transform(text, index);
  }
  return text;
}

/** Widest line width (in columns) of a multi-line string. */
export function widestLine(text: string): number {
  let max = 0;
  for (const line of text.split("\n")) {
    const w = stringWidth(line);
    if (w > max) max = w;
  }
  return max;
}

/** Take graphemes from the front of `segs` up to `budget` display columns. */
function takeFront(segs: string[], budget: number): string {
  let out = "";
  let w = 0;
  for (const g of segs) {
    const gw = stringWidth(g);
    if (w + gw > budget) break;
    out += g;
    w += gw;
  }
  return out;
}

/** Take graphemes from the back of `segs` up to `budget` display columns. */
function takeBack(segs: string[], budget: number): string {
  let out = "";
  let w = 0;
  for (let i = segs.length - 1; i >= 0; i -= 1) {
    const gw = stringWidth(segs[i]);
    if (w + gw > budget) break;
    out = segs[i] + out;
    w += gw;
  }
  return out;
}

/**
 * Truncate a single line to `width` columns with an ellipsis, per a `wrap`
 * mode: `truncate`/`truncate-end`/`end` cut the end, `truncate-start` the
 * start, and `truncate-middle`/`middle` the middle.
 */
export function truncate(text: string, width: number, mode: string): string {
  if (width <= 0) return "";
  if (stringWidth(text) <= width) return text;
  if (width === 1) return "…";
  const segs = [...SEGMENTER.segment(text)].map((s) => s.segment);
  if (mode === "truncate-start") {
    return "…" + takeBack(segs, width - 1);
  }
  if (mode === "truncate-middle" || mode === "middle") {
    const head = Math.floor((width - 1) / 2);
    return takeFront(segs, head) + "…" + takeBack(segs, width - 1 - head);
  }
  return takeFront(segs, width - 1) + "…";
}

/**
 * Word-wrap `text` to `width` columns. Existing newlines are hard breaks; words
 * longer than the width are broken on grapheme boundaries. Always returns at
 * least one (possibly empty) line.
 */
export function wrapText(text: string, width: number): string[] {
  const out: string[] = [];
  for (const rawLine of text.split("\n")) {
    if (width <= 0 || stringWidth(rawLine) <= width) {
      out.push(rawLine);
      continue;
    }
    let cur = "";
    let curW = 0;
    const flush = () => {
      out.push(cur);
      cur = "";
      curW = 0;
    };
    for (const word of rawLine.split(" ")) {
      const sep = cur ? 1 : 0;
      const wordW = stringWidth(word);
      if (curW + sep + wordW <= width) {
        cur = cur ? `${cur} ${word}` : word;
        curW += sep + wordW;
      } else {
        if (cur) flush();
        if (wordW > width) {
          // Hard-break a word longer than the line.
          for (const { segment } of SEGMENTER.segment(word)) {
            const gW = stringWidth(segment);
            if (curW + gW > width && cur) flush();
            cur += segment;
            curW += gW;
          }
        } else {
          cur = word;
          curW = wordW;
        }
      }
    }
    flush();
  }
  return out.length > 0 ? out : [""];
}
