/**
 * Yoga flexbox layout. Builds a Yoga tree from the DOM (applying Box/Text
 * styles), measures text via a Yoga measure function, computes the layout, and
 * paints each text run into a positioned cell grid that serializes to terminal
 * rows. This replaces the scaffold stacking layout: `<Box>` now honors
 * flexDirection, sizing, flex grow/shrink, alignment, padding, margins, and
 * gaps exactly as Yoga (and thus Ink) computes them.
 *
 * Styling (color/SGR) and borders are layered on in the styling/border steps;
 * this step is correct geometry + text placement.
 */
import Yoga from "yoga-layout";
import stringWidth from "string-width";
import type { DOMElement, DOMNode } from "./dom.js";
import type { Styles } from "./styles.js";
import { squashText, truncate, widestLine, wrapText } from "./text.js";
import { styleToOpen } from "./ansi.js";

// Yoga node type is untyped here; the runtime API is what matters.
type YogaNode = any;

const SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });

// NOTE on Yoga node reuse: pooling reset nodes across layouts was attempted to
// avoid per-render wasm create/free churn, but yoga-wasm corrupts its measure-
// function callback table when a node carrying a measure func is reset and
// reused (calculateLayout then faults with "null function or function signature
// mismatch"). freeRecursive() per layout is the stable approach; layout runs
// per React commit (not per streaming frame, which is the byte-hot path the
// core already pools), so the churn is not on the critical path.

type BorderChars = {
  topLeft: string;
  top: string;
  topRight: string;
  left: string;
  right: string;
  bottomLeft: string;
  bottom: string;
  bottomRight: string;
};

const BORDERS: Record<string, BorderChars> = {
  single: { topLeft: "┌", top: "─", topRight: "┐", left: "│", right: "│", bottomLeft: "└", bottom: "─", bottomRight: "┘" },
  double: { topLeft: "╔", top: "═", topRight: "╗", left: "║", right: "║", bottomLeft: "╚", bottom: "═", bottomRight: "╝" },
  round: { topLeft: "╭", top: "─", topRight: "╮", left: "│", right: "│", bottomLeft: "╰", bottom: "─", bottomRight: "╯" },
  bold: { topLeft: "┏", top: "━", topRight: "┓", left: "┃", right: "┃", bottomLeft: "┗", bottom: "━", bottomRight: "┛" },
  singleDouble: { topLeft: "╓", top: "─", topRight: "╖", left: "║", right: "║", bottomLeft: "╙", bottom: "─", bottomRight: "╜" },
  doubleSingle: { topLeft: "╒", top: "═", topRight: "╕", left: "│", right: "│", bottomLeft: "╘", bottom: "═", bottomRight: "╛" },
  classic: { topLeft: "+", top: "-", topRight: "+", left: "|", right: "|", bottomLeft: "+", bottom: "-", bottomRight: "+" },
  arrow: { topLeft: "↘", top: "↓", topRight: "↙", left: "→", right: "←", bottomLeft: "↗", bottom: "↑", bottomRight: "↖" },
};

function alignValue(value: string): number {
  switch (value) {
    case "center":
      return Yoga.ALIGN_CENTER;
    case "flex-end":
      return Yoga.ALIGN_FLEX_END;
    case "stretch":
      return Yoga.ALIGN_STRETCH;
    case "auto":
      return Yoga.ALIGN_AUTO;
    default:
      return Yoga.ALIGN_FLEX_START;
  }
}

function justifyValue(value: string): number {
  switch (value) {
    case "center":
      return Yoga.JUSTIFY_CENTER;
    case "flex-end":
      return Yoga.JUSTIFY_FLEX_END;
    case "space-between":
      return Yoga.JUSTIFY_SPACE_BETWEEN;
    case "space-around":
      return Yoga.JUSTIFY_SPACE_AROUND;
    case "space-evenly":
      return Yoga.JUSTIFY_SPACE_EVENLY;
    default:
      return Yoga.JUSTIFY_FLEX_START;
  }
}

function applyDimension(set: (v: number) => void, setPercent: (v: number) => void, value: number | string | undefined): void {
  if (typeof value === "number") {
    set(value);
  } else if (typeof value === "string" && value.endsWith("%")) {
    setPercent(Number.parseFloat(value));
  }
}

function applyEdges(
  setEdge: (edge: number, value: number) => void,
  all: number | undefined,
  x: number | undefined,
  y: number | undefined,
  top: number | undefined,
  bottom: number | undefined,
  left: number | undefined,
  right: number | undefined,
): void {
  if (all !== undefined) setEdge(Yoga.EDGE_ALL, all);
  if (x !== undefined) setEdge(Yoga.EDGE_HORIZONTAL, x);
  if (y !== undefined) setEdge(Yoga.EDGE_VERTICAL, y);
  if (top !== undefined) setEdge(Yoga.EDGE_TOP, top);
  if (bottom !== undefined) setEdge(Yoga.EDGE_BOTTOM, bottom);
  if (left !== undefined) setEdge(Yoga.EDGE_LEFT, left);
  if (right !== undefined) setEdge(Yoga.EDGE_RIGHT, right);
}

function applyStyle(yn: YogaNode, style: Styles): void {
  switch (style.flexDirection) {
    case "row":
      yn.setFlexDirection(Yoga.FLEX_DIRECTION_ROW);
      break;
    case "row-reverse":
      yn.setFlexDirection(Yoga.FLEX_DIRECTION_ROW_REVERSE);
      break;
    case "column-reverse":
      yn.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN_REVERSE);
      break;
    case "column":
      yn.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
      break;
    default:
      break;
  }
  if (style.flexGrow !== undefined) yn.setFlexGrow(style.flexGrow);
  if (style.flexShrink !== undefined) yn.setFlexShrink(style.flexShrink);
  if (typeof style.flexBasis === "number") yn.setFlexBasis(style.flexBasis);
  if (style.flexWrap === "wrap") yn.setFlexWrap(Yoga.WRAP_WRAP);
  if (style.flexWrap === "wrap-reverse") yn.setFlexWrap(Yoga.WRAP_WRAP_REVERSE);
  if (style.alignItems) yn.setAlignItems(alignValue(style.alignItems));
  if (style.alignSelf) yn.setAlignSelf(alignValue(style.alignSelf));
  if (style.justifyContent) yn.setJustifyContent(justifyValue(style.justifyContent));

  applyDimension(
    (v) => yn.setWidth(v),
    (v) => yn.setWidthPercent(v),
    style.width,
  );
  applyDimension(
    (v) => yn.setHeight(v),
    (v) => yn.setHeightPercent(v),
    style.height,
  );
  applyDimension(
    (v) => yn.setMinWidth(v),
    (v) => yn.setMinWidthPercent(v),
    style.minWidth,
  );
  applyDimension(
    (v) => yn.setMinHeight(v),
    (v) => yn.setMinHeightPercent(v),
    style.minHeight,
  );

  applyEdges(
    (e, v) => yn.setPadding(e, v),
    style.padding,
    style.paddingX,
    style.paddingY,
    style.paddingTop,
    style.paddingBottom,
    style.paddingLeft,
    style.paddingRight,
  );
  applyEdges(
    (e, v) => yn.setMargin(e, v),
    style.margin,
    style.marginX,
    style.marginY,
    style.marginTop,
    style.marginBottom,
    style.marginLeft,
    style.marginRight,
  );

  if (style.gap !== undefined) yn.setGap(Yoga.GUTTER_ALL, style.gap);
  if (style.rowGap !== undefined) yn.setGap(Yoga.GUTTER_ROW, style.rowGap);
  if (style.columnGap !== undefined) yn.setGap(Yoga.GUTTER_COLUMN, style.columnGap);
  if (style.display === "none") yn.setDisplay(Yoga.DISPLAY_NONE);
  if (style.position === "absolute") yn.setPositionType(Yoga.POSITION_TYPE_ABSOLUTE);

  // Borders reserve one cell on each present edge so content is inset.
  if (style.borderStyle) {
    yn.setBorder(Yoga.EDGE_TOP, style.borderTop === false ? 0 : 1);
    yn.setBorder(Yoga.EDGE_BOTTOM, style.borderBottom === false ? 0 : 1);
    yn.setBorder(Yoga.EDGE_LEFT, style.borderLeft === false ? 0 : 1);
    yn.setBorder(Yoga.EDGE_RIGHT, style.borderRight === false ? 0 : 1);
  }
}

function isTextElement(node: DOMNode): boolean {
  return node.nodeName === "ink-text" || node.nodeName === "ink-virtual-text";
}

/** Build a Yoga node for a DOM element (recursively), attaching it to the node. */
function buildNode(node: DOMElement): YogaNode {
  const yn = Yoga.Node.create();
  applyStyle(yn, node.style);
  node.yogaNode = yn;

  if (isTextElement(node)) {
    const wrapMode = node.style.wrap;
    yn.setMeasureFunc((width: number, widthMode: number) => {
      const text = squashText(node);
      if (wrapMode && wrapMode !== "wrap") {
        const w = widestLine(text);
        const measured =
          widthMode === Yoga.MEASURE_MODE_EXACTLY
            ? width
            : widthMode === Yoga.MEASURE_MODE_AT_MOST
              ? Math.min(w, width)
              : w;
        return { width: measured, height: text.split("\n").length };
      }
      if (widthMode === Yoga.MEASURE_MODE_UNDEFINED || !Number.isFinite(width)) {
        return { width: widestLine(text), height: text.split("\n").length };
      }
      const lines = wrapText(text, Math.max(1, Math.floor(width)));
      const measuredWidth = lines.reduce((m, l) => Math.max(m, stringWidth(l)), 0);
      return {
        width: widthMode === Yoga.MEASURE_MODE_EXACTLY ? width : measuredWidth,
        height: lines.length,
      };
    });
    return yn;
  }

  let index = 0;
  for (const child of node.childNodes) {
    if (child.nodeName === "#text") {
      continue; // loose text under a box is ignored (must be wrapped in <Text>)
    }
    if (child.style.display === "none") {
      continue;
    }
    if (child.staticNode) {
      continue; // <Static> is laid out separately (-> transcript), not in flow
    }
    const childYoga = buildNode(child);
    yn.insertChild(childYoga, index);
    index += 1;
  }
  return yn;
}

/** Merge a child `<Text>` style over its parent's: colors override when set,
 *  boolean attributes accumulate (so nested bold+italic both apply). */
function mergeStyle(parent: Styles, child: Styles): Styles {
  return {
    color: child.color ?? parent.color,
    backgroundColor: child.backgroundColor ?? parent.backgroundColor,
    dimColor: parent.dimColor || child.dimColor,
    bold: parent.bold || child.bold,
    italic: parent.italic || child.italic,
    underline: parent.underline || child.underline,
    strikethrough: parent.strikethrough || child.strikethrough,
    inverse: parent.inverse || child.inverse,
    wrap: child.wrap ?? parent.wrap,
  };
}

/** Walk a text element into a flat list of `{ g, sgr }` graphemes, where each
 *  nested `<Text>`'s style merges over its parent — so a `<Text color="red">`
 *  containing a `<Text color="blue">` styles each span correctly. The
 *  concatenation of `g` equals `squashText(node)`, so a position walk can map
 *  these SGR codes onto the wrapped output without changing the wrap. */
function styledGraphemes(node: DOMNode, parentStyle: Styles): Array<{ g: string; sgr: string }> {
  if (node.nodeName === "#text") {
    const sgr = styleToOpen(parentStyle);
    return [...SEGMENTER.segment(node.nodeValue)].map((s) => ({ g: s.segment, sgr }));
  }
  if (node.nodeName === "ink-text" || node.nodeName === "ink-virtual-text") {
    const effective = mergeStyle(parentStyle, node.style);
    if (typeof node.internal_transform === "function") {
      // A Transform rewrites the whole subtree's text; treat it as one styled
      // run (per-span styling inside a Transform is not meaningful).
      const sgr = styleToOpen(effective);
      return [...SEGMENTER.segment(squashText(node))].map((s) => ({ g: s.segment, sgr }));
    }
    const out: Array<{ g: string; sgr: string }> = [];
    for (const child of node.childNodes) {
      out.push(...styledGraphemes(child, effective));
    }
    return out;
  }
  return [];
}

/** A painted cell: a grapheme (`""` marks a wide-glyph continuation) plus the
 *  SGR open code that styles it (`""` = default). */
type GridCell = { ch: string; sgr: string };
type Grid = GridCell[][];

/** A clip rectangle (exclusive `x1`/`y1`); `undefined` means unclipped. */
type Clip = { x0: number; y0: number; x1: number; y1: number } | undefined;

function inClip(clip: Clip, x: number, y: number): boolean {
  return !clip || (x >= clip.x0 && x < clip.x1 && y >= clip.y0 && y < clip.y1);
}

function intersectClip(a: Clip, b: { x0: number; y0: number; x1: number; y1: number }): Clip {
  if (!a) return b;
  return {
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1),
  };
}

function writeText(grid: Grid, x: number, y: number, text: string, sgr: string, clip: Clip): void {
  if (y < 0 || x < 0) return;
  if (!grid[y]) grid[y] = [];
  const row = grid[y];
  let col = x;
  for (const { segment } of SEGMENTER.segment(text)) {
    if (segment === "\n") continue;
    const w = stringWidth(segment);
    if (w === 0) {
      // fold zero-width onto previous cell if any
      const prev = row[col - 1];
      if (col > 0 && prev !== undefined && prev.ch !== "") {
        prev.ch += segment;
      }
      continue;
    }
    if (inClip(clip, col, y)) {
      row[col] = { ch: segment, sgr };
      for (let k = 1; k < w; k += 1) {
        if (inClip(clip, col + k, y)) row[col + k] = { ch: "", sgr: "" };
      }
    }
    col += w;
  }
}

function writeChar(grid: Grid, x: number, y: number, ch: string, sgr: string, clip: Clip): void {
  if (x < 0 || y < 0) return;
  if (!inClip(clip, x, y)) return;
  if (!grid[y]) grid[y] = [];
  grid[y][x] = { ch, sgr };
}

/** Draw a box's border rectangle (honoring per-edge toggles and colors). */
function drawBorder(
  node: DOMElement,
  left: number,
  top: number,
  width: number,
  height: number,
  grid: Grid,
  clip: Clip,
): void {
  const style = node.style;
  if (!style.borderStyle || width < 2 || height < 2) return;
  const c = BORDERS[style.borderStyle] ?? BORDERS.single;
  const showTop = style.borderTop !== false;
  const showBottom = style.borderBottom !== false;
  const showLeft = style.borderLeft !== false;
  const showRight = style.borderRight !== false;
  const right = left + width - 1;
  const bottom = top + height - 1;

  // Per-edge SGR: a per-edge color falls back to the box's borderColor, and a
  // per-edge dim falls back to borderDimColor.
  const edge = (color: string | undefined, dim: boolean | undefined): string =>
    styleToOpen({ color: color ?? style.borderColor, dimColor: dim ?? style.borderDimColor });
  const topSgr = edge(style.borderTopColor, style.borderTopDimColor);
  const bottomSgr = edge(style.borderBottomColor, style.borderBottomDimColor);
  const leftSgr = edge(style.borderLeftColor, style.borderLeftDimColor);
  const rightSgr = edge(style.borderRightColor, style.borderRightDimColor);

  if (showTop) {
    for (let x = left + 1; x < right; x += 1) writeChar(grid, x, top, c.top, topSgr, clip);
  }
  if (showBottom) {
    for (let x = left + 1; x < right; x += 1) writeChar(grid, x, bottom, c.bottom, bottomSgr, clip);
  }
  if (showLeft) {
    for (let y = top + 1; y < bottom; y += 1) writeChar(grid, left, y, c.left, leftSgr, clip);
  }
  if (showRight) {
    for (let y = top + 1; y < bottom; y += 1) writeChar(grid, right, y, c.right, rightSgr, clip);
  }
  // Corners are drawn where both adjoining edges are present (colored by the
  // top/bottom edge they sit on).
  if (showTop && showLeft) writeChar(grid, left, top, c.topLeft, topSgr, clip);
  if (showTop && showRight) writeChar(grid, right, top, c.topRight, topSgr, clip);
  if (showBottom && showLeft) writeChar(grid, left, bottom, c.bottomLeft, bottomSgr, clip);
  if (showBottom && showRight) writeChar(grid, right, bottom, c.bottomRight, bottomSgr, clip);
}

/** Paint a laid-out subtree into the grid at the given absolute offset, clipped
 *  to `clip` (set by an ancestor with `overflow: hidden`). */
function paint(node: DOMElement, offsetX: number, offsetY: number, grid: Grid, clip: Clip): void {
  const yn = node.yogaNode as YogaNode;
  if (!yn) return;
  const left = offsetX + yn.getComputedLeft();
  const top = offsetY + yn.getComputedTop();

  if (isTextElement(node)) {
    const width = Math.max(1, Math.round(yn.getComputedWidth()));
    const text = squashText(node);
    const wrapMode = node.style.wrap;
    const lines =
      wrapMode && wrapMode !== "wrap"
        ? text.split("\n").map((l) => truncate(l, width, wrapMode))
        : wrapText(text, width);

    // Per-span styling: walk the styled graphemes alongside the wrapped output,
    // assigning each visible grapheme its span's SGR. The text content still
    // comes from wrapText (so wrap stays consistent with the measure function);
    // SGR is best-effort metadata layered on top.
    const spans = styledGraphemes(node, {});
    let si = 0;
    const baseLeft = Math.round(left);
    const baseTop = Math.round(top);
    for (let i = 0; i < lines.length; i += 1) {
      let col = baseLeft;
      for (const { segment } of SEGMENTER.segment(lines[i])) {
        while (si < spans.length && spans[si].g !== segment) si += 1;
        const sgr = si < spans.length ? spans[si].sgr : "";
        if (si < spans.length) si += 1;
        writeText(grid, col, baseTop + i, segment, sgr, clip);
        col += stringWidth(segment);
      }
    }
    return;
  }

  const w = Math.round(yn.getComputedWidth());
  const hgt = Math.round(yn.getComputedHeight());

  if (node.style.borderStyle) {
    drawBorder(node, Math.round(left), Math.round(top), w, hgt, grid, clip);
  }

  // `overflow: hidden` clips descendant content to this box's bounds.
  let childClip = clip;
  if (node.style.overflow === "hidden" || node.style.overflowX === "hidden" || node.style.overflowY === "hidden") {
    childClip = intersectClip(clip, {
      x0: Math.round(left),
      y0: Math.round(top),
      x1: Math.round(left) + w,
      y1: Math.round(top) + hgt,
    });
  }

  for (const child of node.childNodes) {
    if (child.nodeName === "#text" || child.style.display === "none") {
      continue;
    }
    // Skip static subtrees: buildNode excludes them from the Yoga tree, but a
    // separate static layout pass may have left a cached-layout stub on their
    // yogaNode — without this guard, paint would draw the static content into
    // the dynamic grid.
    if (child.staticNode) {
      continue;
    }
    paint(child, left, top, grid, childClip);
  }
}

const RESET = `${String.fromCharCode(27)}[0m`;

/** Serialize a cell grid to terminal rows with inline SGR. Continuations are
 *  skipped, interior gaps become spaces, trailing blanks are dropped, and SGR
 *  codes are emitted on style change (the core re-parses and minimizes them). */
function gridToLines(grid: Grid, height: number): string[] {
  const lines: string[] = [];
  for (let y = 0; y < height; y += 1) {
    const row = grid[y];
    if (!row) {
      lines.push("");
      continue;
    }
    // Last column holding a real (non-continuation) glyph.
    let end = -1;
    for (let col = 0; col < row.length; col += 1) {
      const cell = row[col];
      if (cell !== undefined && cell.ch !== "") end = col;
    }
    if (end < 0) {
      lines.push("");
      continue;
    }
    let line = "";
    let current = "";
    for (let col = 0; col <= end; col += 1) {
      const cell = row[col];
      if (cell !== undefined && cell.ch === "") continue; // continuation
      const code = cell === undefined ? "" : cell.sgr;
      if (code !== current) {
        if (current !== "") line += RESET;
        if (code !== "") line += code;
        current = code;
      }
      line += cell === undefined ? " " : cell.ch;
    }
    if (current !== "") line += RESET;
    lines.push(line);
  }
  return lines;
}

/**
 * Lay out a list of sibling DOM elements as a column of the given width and
 * return the painted terminal rows. Yoga nodes are freed after painting.
 */
export function layoutNodesToLines(children: DOMElement[], width: number): string[] {
  const root = Yoga.Node.create();
  root.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
  root.setWidth(width);

  let index = 0;
  for (const child of children) {
    if (child.style.display === "none") continue;
    const yn = buildNode(child);
    root.insertChild(yn, index);
    index += 1;
  }

  root.calculateLayout(width, undefined, Yoga.DIRECTION_LTR);

  const grid: Grid = [];
  for (const child of children) {
    if (child.style.display === "none" || !child.yogaNode) continue;
    paint(child, 0, 0, grid, undefined);
  }
  const height = Math.max(Math.round(root.getComputedHeight()), grid.length);

  const lines = gridToLines(grid, height);

  // Cache each node's computed box onto a lightweight stub so measureElement()
  // returns real dimensions, then return the Yoga nodes to the pool (reset and
  // reused next layout) instead of freeing them.
  cacheLayout(children);
  root.freeRecursive();

  return lines;
}

/** A frozen snapshot of a node's computed layout, exposed via measureElement. */
export type ComputedLayout = {
  getComputedWidth: () => number;
  getComputedHeight: () => number;
  getComputedLeft: () => number;
  getComputedTop: () => number;
};

function cacheLayout(nodes: DOMNode[]): void {
  for (const node of nodes) {
    if (node.nodeName === "#text") continue;
    const yn = node.yogaNode as YogaNode;
    if (yn && typeof yn.getComputedWidth === "function") {
      const width = yn.getComputedWidth();
      const heightValue = yn.getComputedHeight();
      const left = yn.getComputedLeft();
      const top = yn.getComputedTop();
      const stub: ComputedLayout = {
        getComputedWidth: () => width,
        getComputedHeight: () => heightValue,
        getComputedLeft: () => left,
        getComputedTop: () => top,
      };
      node.yogaNode = stub;
    }
    cacheLayout(node.childNodes);
  }
}
