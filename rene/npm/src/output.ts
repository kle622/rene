/**
 * Render the DOM tree to terminal output.
 *
 * NOTE: this is a scaffold renderer — a simple vertical stack of box children
 * with inline text — enough to run basic apps. Full Yoga flexbox layout,
 * styling, borders, and wrapping replace it in the layout/styling steps. It
 * already separates `<Static>` subtrees (write-once, → transcript) from the
 * dynamic tree (→ live region), which is the split the core needs.
 */
import type { DOMElement, DOMNode } from "./dom.js";

export type Rendered = {
  /** Lines produced by `<Static>` content this render (written once). */
  staticLines: string[];
  /** The dynamic frame, as a single string with `\n` between rows. */
  output: string;
};

/** Concatenate the text of a text element's descendants, applying transforms. */
function squashText(node: DOMNode, index = 0): string {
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

/** Render a non-text node to a list of lines (box children stack vertically). */
function renderLines(node: DOMElement): string[] {
  const lines: string[] = [];
  for (const child of node.childNodes) {
    if (child.nodeName === "#text") {
      lines.push(child.nodeValue);
    } else if (child.nodeName === "ink-text" || child.nodeName === "ink-virtual-text") {
      lines.push(squashText(child));
    } else if (child.nodeName === "ink-box") {
      if (child.style.display === "none") {
        continue;
      }
      lines.push(...renderLines(child));
    }
  }
  return lines;
}

/** Lines produced by a single node, dispatching on its kind. */
function linesOf(node: DOMNode): string[] {
  if (node.nodeName === "#text") {
    return [node.nodeValue];
  }
  if (node.nodeName === "ink-text" || node.nodeName === "ink-virtual-text") {
    return [squashText(node)];
  }
  if (node.nodeName === "ink-box") {
    if (node.style.display === "none") {
      return [];
    }
    return renderLines(node);
  }
  return [];
}

/** Render the root, separating static content from the dynamic frame. */
export function renderToOutput(root: DOMElement): Rendered {
  const staticLines: string[] = [];
  const dynamicLines: string[] = [];

  for (const child of root.childNodes) {
    if (child.nodeName !== "#text" && child.staticNode) {
      staticLines.push(...linesOf(child));
    } else {
      dynamicLines.push(...linesOf(child));
    }
  }

  return { staticLines, output: dynamicLines.join("\n") };
}
