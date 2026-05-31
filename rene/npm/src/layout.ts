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
import { stringWidth } from "./width.js";
import type { DOMElement, DOMNode } from "./dom.js";
import type { Styles } from "./styles.js";
import { squashText, truncate, widestLine, wrapText } from "./text.js";
import { styleToOpen } from "./ansi.js";

// Yoga node type is untyped here; the runtime API is what matters.
type YogaNode = any;

const SEGMENTER = new Intl.Segmenter("en", { granularity: "grapheme" });

// Yoga nodes are owned by the reconciler and PERSIST across frames (created in
// createInstance, freed in removeChild/unmount) — like Ink. The per-frame
// layout only re-applies changed styles (in commitUpdate) and runs
// calculateLayout once, instead of rebuilding the whole tree every frame.
// `applyStyle` is therefore idempotent: it sets every property to its value or
// its Yoga default, so reusing a node never leaves stale (sticky) state.
//
// (We never call `reset()` on a reused node: yoga-wasm corrupts its measure-
// function callback table on reset+reuse. The measure func is set ONCE on
// text-node creation and the node persists, which avoids that bug.)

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

function flexDirectionValue(v: Styles["flexDirection"]): number {
  switch (v) {
    case "row":
      return Yoga.FLEX_DIRECTION_ROW;
    case "row-reverse":
      return Yoga.FLEX_DIRECTION_ROW_REVERSE;
    case "column-reverse":
      return Yoga.FLEX_DIRECTION_COLUMN_REVERSE;
    default:
      return Yoga.FLEX_DIRECTION_COLUMN;
  }
}

function flexWrapValue(v: Styles["flexWrap"]): number {
  switch (v) {
    case "wrap":
      return Yoga.WRAP_WRAP;
    case "wrap-reverse":
      return Yoga.WRAP_WRAP_REVERSE;
    default:
      return Yoga.WRAP_NO_WRAP;
  }
}

/** Set a dimension (width/height) to a fixed/percent value, or `auto` when unset. */
function applyDimension(
  set: (v: number) => void,
  setPercent: (v: number) => void,
  setAuto: () => void,
  value: number | string | undefined,
): void {
  if (typeof value === "number") set(value);
  else if (typeof value === "string" && value.endsWith("%")) setPercent(Number.parseFloat(value));
  else setAuto();
}

/** Set a min dimension to a value, or clear it (NaN = undefined) when unset. */
function applyMin(
  set: (v: number) => void,
  setPercent: (v: number) => void,
  value: number | string | undefined,
): void {
  if (typeof value === "number") set(value);
  else if (typeof value === "string" && value.endsWith("%")) setPercent(Number.parseFloat(value));
  else set(Number.NaN);
}

/** Resolve a per-edge value from specific > axis > all, defaulting to 0. */
function edgeValue(specific: number | undefined, axis: number | undefined, all: number | undefined): number {
  return specific ?? axis ?? all ?? 0;
}

/**
 * Apply a style to a Yoga node **idempotently**: every property is set to its
 * value or its Yoga default, so the same persistent node can be reused across
 * renders without leaving stale (sticky) state. Used on both create and update.
 */
export function applyStyle(yn: YogaNode, style: Styles): void {
  yn.setFlexDirection(flexDirectionValue(style.flexDirection));
  yn.setFlexGrow(style.flexGrow ?? 0);
  yn.setFlexShrink(style.flexShrink ?? 0);
  if (typeof style.flexBasis === "number") yn.setFlexBasis(style.flexBasis);
  else yn.setFlexBasisAuto();
  yn.setFlexWrap(flexWrapValue(style.flexWrap));
  yn.setAlignItems(style.alignItems ? alignValue(style.alignItems) : Yoga.ALIGN_STRETCH);
  yn.setAlignSelf(style.alignSelf ? alignValue(style.alignSelf) : Yoga.ALIGN_AUTO);
  yn.setJustifyContent(style.justifyContent ? justifyValue(style.justifyContent) : Yoga.JUSTIFY_FLEX_START);

  applyDimension((v) => yn.setWidth(v), (v) => yn.setWidthPercent(v), () => yn.setWidthAuto(), style.width);
  applyDimension((v) => yn.setHeight(v), (v) => yn.setHeightPercent(v), () => yn.setHeightAuto(), style.height);
  applyMin((v) => yn.setMinWidth(v), (v) => yn.setMinWidthPercent(v), style.minWidth);
  applyMin((v) => yn.setMinHeight(v), (v) => yn.setMinHeightPercent(v), style.minHeight);

  // Resolve and set all four edges explicitly so reuse never leaves a stale one.
  yn.setPadding(Yoga.EDGE_TOP, edgeValue(style.paddingTop, style.paddingY, style.padding));
  yn.setPadding(Yoga.EDGE_BOTTOM, edgeValue(style.paddingBottom, style.paddingY, style.padding));
  yn.setPadding(Yoga.EDGE_LEFT, edgeValue(style.paddingLeft, style.paddingX, style.padding));
  yn.setPadding(Yoga.EDGE_RIGHT, edgeValue(style.paddingRight, style.paddingX, style.padding));
  yn.setMargin(Yoga.EDGE_TOP, edgeValue(style.marginTop, style.marginY, style.margin));
  yn.setMargin(Yoga.EDGE_BOTTOM, edgeValue(style.marginBottom, style.marginY, style.margin));
  yn.setMargin(Yoga.EDGE_LEFT, edgeValue(style.marginLeft, style.marginX, style.margin));
  yn.setMargin(Yoga.EDGE_RIGHT, edgeValue(style.marginRight, style.marginX, style.margin));

  yn.setGap(Yoga.GUTTER_ROW, style.rowGap ?? style.gap ?? 0);
  yn.setGap(Yoga.GUTTER_COLUMN, style.columnGap ?? style.gap ?? 0);

  yn.setDisplay(style.display === "none" ? Yoga.DISPLAY_NONE : Yoga.DISPLAY_FLEX);
  yn.setPositionType(style.position === "absolute" ? Yoga.POSITION_TYPE_ABSOLUTE : Yoga.POSITION_TYPE_RELATIVE);

  // Borders reserve one cell on each present edge so content is inset.
  const hasBorder = Boolean(style.borderStyle);
  yn.setBorder(Yoga.EDGE_TOP, hasBorder && style.borderTop !== false ? 1 : 0);
  yn.setBorder(Yoga.EDGE_BOTTOM, hasBorder && style.borderBottom !== false ? 1 : 0);
  yn.setBorder(Yoga.EDGE_LEFT, hasBorder && style.borderLeft !== false ? 1 : 0);
  yn.setBorder(Yoga.EDGE_RIGHT, hasBorder && style.borderRight !== false ? 1 : 0);
}

export function isTextElement(node: DOMNode): boolean {
  return node.nodeName === "ink-text" || node.nodeName === "ink-virtual-text";
}

/** A new, unattached Yoga node for a DOM element. */
export function createYogaNode(): YogaNode {
  return Yoga.Node.create();
}

/** The persistent Yoga root for a render container (a column flex root). */
export function createContainerYoga(): YogaNode {
  const yn = Yoga.Node.create();
  yn.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
  return yn;
}

/** Free a Yoga node and its whole subtree. */
export function freeYogaNode(yn: YogaNode): void {
  yn.freeRecursive();
}

/** Set the text-measure function on a node, **once**, on text-node creation.
 *  The closure reads `squashText(node)` and `node.style.wrap` lazily, so style
 *  or text updates need no re-set (resetting the measure func corrupts wasm). */
export function setTextMeasureFunc(yn: YogaNode, node: DOMElement): void {
  yn.setMeasureFunc((width: number, widthMode: number) => {
    const text = squashText(node);
    const wrapMode = node.style.wrap;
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

/** Place a single, already-segmented grapheme `ch` of display width `w` at
 *  `(x, y)`. A zero-width cluster folds onto the previous cell; a wide glyph
 *  (`w === 2`) fills the continuation column. The caller supplies `w` (it was
 *  measured during the wrap walk), so this avoids re-segmenting/re-measuring. */
function placeGrapheme(grid: Grid, x: number, y: number, ch: string, w: number, sgr: string, clip: Clip): void {
  if (y < 0 || x < 0) return;
  if (!grid[y]) grid[y] = [];
  const row = grid[y];
  if (w === 0) {
    // fold zero-width onto previous cell if any
    const prev = row[x - 1];
    if (x > 0 && prev !== undefined && prev.ch !== "") {
      prev.ch += ch;
    }
    return;
  }
  if (inClip(clip, x, y)) {
    row[x] = { ch, sgr };
    for (let k = 1; k < w; k += 1) {
      if (inClip(clip, x + k, y)) row[x + k] = { ch: "", sgr: "" };
    }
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
      const rowY = baseTop + i;
      for (const { segment } of SEGMENTER.segment(lines[i])) {
        while (si < spans.length && spans[si].g !== segment) si += 1;
        const sgr = si < spans.length ? spans[si].sgr : "";
        if (si < spans.length) si += 1;
        if (segment === "\n") continue; // wrapped lines have no newline; guard anyway
        const w = stringWidth(segment);
        placeGrapheme(grid, col, rowY, segment, w, sgr, clip);
        col += w;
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
    // Skip static subtrees: they are orphan Yoga roots (never inserted into the
    // dynamic tree) and laid out separately by `layoutNodesToLines`. Their
    // persistent node still carries computed layout from that pass, so without
    // this guard paint would draw the static content into the dynamic grid too.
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
 * A live frame encoded as flat typed arrays for the streaming core's structured
 * `setLiveCells` path, bypassing the SGR-string build here and the core's
 * re-parse. Layout:
 * - `text`: UTF-8 bytes of every glyph cluster concatenated (lead glyphs and
 *   interior-gap spaces; wide-glyph continuations contribute no bytes);
 * - `glyphOffsets`: `glyphCount + 1` byte offsets into `text` (glyph `i` spans
 *   `[offsets[i], offsets[i + 1])`);
 * - `rowLengths`: glyphs per physical row (its length is the row count);
 * - `styleTable`: the distinct cell styles as SGR open sequences (`""` =
 *   default), parsed once by the core;
 * - `styleIndex`: per-glyph index into `styleTable`.
 */
export type LiveCells = {
  text: Buffer;
  glyphOffsets: Uint32Array;
  rowLengths: Uint16Array;
  styleTable: string[];
  styleIndex: Uint16Array;
  /** Physical row count (== `rowLengths.length`); the dynamic block's height. */
  rows: number;
};

/** UTF-8 byte length of a single glyph cluster, with an ASCII fast path. */
function glyphByteLen(s: string): number {
  if (s.length === 1 && s.charCodeAt(0) < 0x80) return 1;
  return Buffer.byteLength(s, "utf8");
}

/**
 * Encode a painted cell grid into structured {@link LiveCells}, applying the
 * same rules as {@link gridToLines} so the result is byte-equivalent: wide-glyph
 * continuations are skipped (the core re-expands them), interior gaps become
 * default-styled spaces, and trailing blanks are dropped. Produces exactly
 * `height` rows (matching the string path's line count).
 */
function gridToCells(grid: Grid, height: number): LiveCells {
  const chunks: string[] = [];
  let byteLen = 0;
  const offsets: number[] = [0];
  const rowLengths: number[] = [];
  const styleIndex: number[] = [];
  const styleTable: string[] = [];
  const styleMap = new Map<string, number>();
  const styleIdOf = (sgr: string): number => {
    let id = styleMap.get(sgr);
    if (id === undefined) {
      id = styleTable.length;
      styleTable.push(sgr);
      styleMap.set(sgr, id);
    }
    return id;
  };

  for (let y = 0; y < height; y += 1) {
    const row = grid[y];
    let count = 0;
    if (row) {
      // Last column holding a real (non-continuation) glyph; trailing blanks
      // beyond it are dropped (matching gridToLines).
      let end = -1;
      for (let col = 0; col < row.length; col += 1) {
        const cell = row[col];
        if (cell !== undefined && cell.ch !== "") end = col;
      }
      for (let col = 0; col <= end; col += 1) {
        const cell = row[col];
        if (cell !== undefined && cell.ch === "") continue; // wide-glyph continuation
        const ch = cell === undefined ? " " : cell.ch; // interior gap → default space
        const sgr = cell === undefined ? "" : cell.sgr;
        chunks.push(ch);
        byteLen += glyphByteLen(ch);
        offsets.push(byteLen);
        styleIndex.push(styleIdOf(sgr));
        count += 1;
      }
    }
    rowLengths.push(count);
  }

  return {
    text: Buffer.from(chunks.join(""), "utf8"),
    glyphOffsets: Uint32Array.from(offsets),
    rowLengths: Uint16Array.from(rowLengths),
    styleTable,
    styleIndex: Uint16Array.from(styleIndex),
    rows: rowLengths.length,
  };
}

/** Reconstruct the styled frame string from {@link LiveCells} (for debug
 *  rendering). Mirrors {@link gridToLines}'s SGR-transition encoding, so the
 *  result equals what the string path would have produced. */
export function liveCellsToString(live: LiveCells): string {
  const dec = new TextDecoder();
  const lines: string[] = [];
  let gi = 0;
  for (let r = 0; r < live.rowLengths.length; r += 1) {
    const n = live.rowLengths[r];
    let line = "";
    let current = "";
    for (let k = 0; k < n; k += 1, gi += 1) {
      const ch = dec.decode(live.text.subarray(live.glyphOffsets[gi], live.glyphOffsets[gi + 1]));
      const code = live.styleTable[live.styleIndex[gi]] ?? "";
      if (code !== current) {
        if (current !== "") line += RESET;
        if (code !== "") line += code;
        current = code;
      }
      line += ch;
    }
    if (current !== "") line += RESET;
    lines.push(line);
  }
  return lines.join("\n");
}

/**
 * Lay out the container's **dynamic** tree (the persistent Yoga nodes the
 * reconciler maintains) into a painted cell grid. Runs ONE calculateLayout per
 * frame — no tree build/free. `<Static>` subtrees are orphan Yoga roots (not
 * children of the container), so they are excluded here and laid out by
 * `layoutNodesToLines` separately. Returns the grid plus the frame height (the
 * row count, including trailing blank rows the viewport implies).
 */
function buildDynamicGrid(root: DOMElement, width: number): { grid: Grid; height: number } {
  const yn = root.yogaNode as YogaNode;
  if (!yn) return { grid: [], height: 0 };
  yn.setWidth(width);
  yn.calculateLayout(width, undefined, Yoga.DIRECTION_LTR);

  const grid: Grid = [];
  for (const child of root.childNodes) {
    if (child.nodeName === "#text" || child.staticNode || !child.yogaNode) continue;
    if (child.style.display === "none") continue;
    paint(child, 0, 0, grid, undefined);
  }
  const height = Math.max(Math.round(yn.getComputedHeight()), grid.length);
  return { grid, height };
}

/** Lay out the dynamic tree and serialize it to terminal rows (string path).
 *  Retained for tooling/debug; the live render path uses {@link layoutContainerDynamicCells}. */
export function layoutContainerDynamic(root: DOMElement, width: number): string[] {
  const { grid, height } = buildDynamicGrid(root, width);
  return gridToLines(grid, height);
}

/** Lay out the dynamic tree and encode it as structured cells for the streaming
 *  core's `setLiveCells` — skipping the SGR-string build (and the core's
 *  re-parse). The encoding is byte-equivalent to `layoutContainerDynamic`. */
export function layoutContainerDynamicCells(root: DOMElement, width: number): LiveCells {
  const { grid, height } = buildDynamicGrid(root, width);
  return gridToCells(grid, height);
}

/**
 * Lay out a list of sibling DOM elements (their persistent Yoga subtrees) as a
 * column of the given width and return the painted rows. Used for each
 * `<Static>` block: the static node is an orphan Yoga root, temporarily
 * inserted into a throwaway column root, computed, painted, then detached (its
 * subtree is kept — only the throwaway root is freed).
 */
export function layoutNodesToLines(children: DOMElement[], width: number): string[] {
  const root = Yoga.Node.create();
  root.setFlexDirection(Yoga.FLEX_DIRECTION_COLUMN);
  root.setWidth(width);

  const inserted: DOMElement[] = [];
  let index = 0;
  for (const child of children) {
    if (child.style.display === "none" || !child.yogaNode) continue;
    detachYoga(child.yogaNode as YogaNode);
    root.insertChild(child.yogaNode as YogaNode, index);
    index += 1;
    inserted.push(child);
  }

  root.calculateLayout(width, undefined, Yoga.DIRECTION_LTR);

  const grid: Grid = [];
  for (const child of children) {
    if (child.style.display === "none" || !child.yogaNode) continue;
    paint(child, 0, 0, grid, undefined);
  }
  const height = Math.max(Math.round(root.getComputedHeight()), grid.length);
  const lines = gridToLines(grid, height);

  for (const child of inserted) root.removeChild(child.yogaNode as YogaNode); // detach, keep subtree
  root.freeRecursive(); // frees only the now-childless throwaway root
  return lines;
}

/** Detach a Yoga node from its current owner, if any (for moves / reuse). */
function detachYoga(yn: YogaNode): void {
  const owner = typeof yn.getParent === "function" ? yn.getParent() : null;
  if (owner) owner.removeChild(yn);
}

/** The Yoga child index for `child` under `parent` = count of prior Yoga-eligible
 *  siblings (element nodes that are not `<Static>`; `#text` and static are not
 *  Yoga children of their parent). */
function yogaChildIndex(parent: DOMElement, child: DOMNode): number {
  let idx = 0;
  for (const c of parent.childNodes) {
    if (c === child) break;
    if (c.nodeName !== "#text" && !(c as DOMElement).staticNode) idx += 1;
  }
  return idx;
}

/**
 * Mirror a DOM append/insert in the Yoga tree (called by the reconciler after
 * the DOM mutation). Inserts `child`'s persistent Yoga node under `parent`'s,
 * unless: the child has no Yoga node (`#text`), the child is a `<Static>`
 * subtree (an orphan root, laid out separately), or the parent is a text
 * element (text takes no Yoga children — its measure func sizes it).
 */
export function yogaInsert(parent: DOMElement, child: DOMNode): void {
  if (!child.yogaNode) return;
  if ((child as DOMElement).staticNode) return;
  if (!parent.yogaNode || isTextElement(parent)) return;
  detachYoga(child.yogaNode as YogaNode);
  (parent.yogaNode as YogaNode).insertChild(child.yogaNode as YogaNode, yogaChildIndex(parent, child));
}

/** Mirror a DOM removal in the Yoga tree and free the removed subtree. */
export function yogaRemove(child: DOMNode): void {
  if (!child.yogaNode) return;
  detachYoga(child.yogaNode);
  freeYogaNode(child.yogaNode);
  child.yogaNode = undefined;
}

/**
 * Attach persistent Yoga nodes to a hand-built DOM subtree in one shot,
 * mirroring what the reconciler does incrementally (`createInstance` +
 * `insertChild`). The reconciler builds trees node-by-node and never needs
 * this; it exists for code that constructs a host tree directly (e.g. tests),
 * so `renderToOutput` has the persistent nodes it expects. Free the result with
 * `freeYogaNode(root.yogaNode)` (frees the whole subtree).
 */
export function mountYoga(node: DOMElement): void {
  if (!node.yogaNode) {
    node.yogaNode = node.nodeName === "ink-root" ? createContainerYoga() : createYogaNode();
    if (node.nodeName !== "ink-root") applyStyle(node.yogaNode as YogaNode, node.style);
    if (isTextElement(node)) setTextMeasureFunc(node.yogaNode as YogaNode, node);
  }
  for (const child of node.childNodes) {
    if (child.nodeName === "#text") continue;
    mountYoga(child as DOMElement);
    yogaInsert(node, child as DOMElement);
  }
}
