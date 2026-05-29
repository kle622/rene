/**
 * Text utilities shared by output and Yoga layout: squashing a text element's
 * descendants into a string (applying `<Transform>`), and wrapping text to a
 * column width using display width (so wide chars and clusters count correctly).
 */
import stringWidth from "string-width";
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
