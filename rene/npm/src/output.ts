/**
 * Render the DOM tree to terminal output using Yoga flexbox layout.
 *
 * Splits `<Static>` subtrees (write-once, → scrollback transcript) from the
 * dynamic tree (→ live region), laying each out to positioned terminal rows.
 * The split is the boundary the streaming core needs; the geometry comes from
 * Yoga (see `layout.ts`).
 */
import type { DOMElement } from "./dom.js";
import { layoutNodesToLines } from "./layout.js";

export type Rendered = {
  /** Lines produced by `<Static>` content this render (written once). */
  staticLines: string[];
  /** The dynamic frame, as a single string with `\n` between rows. */
  output: string;
};

/** Render the root at the given viewport width, separating static from dynamic. */
export function renderToOutput(root: DOMElement, width: number): Rendered {
  const staticLines: string[] = [];
  const dynamicChildren: DOMElement[] = [];

  for (const child of root.childNodes) {
    if (child.nodeName === "#text") {
      continue;
    }
    if (child.staticNode) {
      // Each static block is laid out independently and appended once.
      staticLines.push(...layoutNodesToLines([child], width));
    } else {
      dynamicChildren.push(child);
    }
  }

  const output = layoutNodesToLines(dynamicChildren, width).join("\n");
  return { staticLines, output };
}
