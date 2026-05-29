/**
 * Render the DOM tree to terminal output using Yoga flexbox layout.
 *
 * Splits `<Static>` subtrees (write-once, → scrollback transcript) from the
 * dynamic tree (→ live region), laying each out to positioned terminal rows.
 * The split is the boundary the streaming core needs; the geometry comes from
 * Yoga (see `layout.ts`).
 */
import type { DOMElement, DOMNode } from "./dom.js";
import { layoutNodesToLines } from "./layout.js";

export type Rendered = {
  /** Lines produced by `<Static>` content this render (written once). */
  staticLines: string[];
  /** The dynamic frame, as a single string with `\n` between rows. */
  output: string;
};

/** Collect `<Static>` element nodes anywhere in the tree, in document order.
 *  A static subtree is not searched for further static nodes (Static items are
 *  not themselves Static). */
function collectStatic(node: DOMNode, acc: DOMElement[]): void {
  if (node.nodeName === "#text") return;
  for (const child of node.childNodes) {
    if (child.nodeName === "#text") continue;
    if (child.staticNode) {
      acc.push(child);
    } else {
      collectStatic(child, acc);
    }
  }
}

/** Render the root at the given viewport width, separating static from dynamic.
 *  `<Static>` may appear anywhere in the tree; each block is laid out
 *  independently (→ transcript) and excluded from the dynamic flow (the Yoga
 *  build skips static subtrees). */
export function renderToOutput(root: DOMElement, width: number): Rendered {
  const staticLines: string[] = [];
  const staticNodes: DOMElement[] = [];
  collectStatic(root, staticNodes);
  for (const sn of staticNodes) {
    staticLines.push(...layoutNodesToLines([sn], width));
  }

  const dynamicChildren = root.childNodes.filter(
    (c): c is DOMElement => c.nodeName !== "#text" && !c.staticNode,
  );
  const output = layoutNodesToLines(dynamicChildren, width).join("\n");
  return { staticLines, output };
}
