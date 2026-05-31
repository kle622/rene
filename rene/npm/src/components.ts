/**
 * The Ink component set. Each maps its props onto the host element tree
 * (`ink-box` / `ink-text`) exactly as Ink does, so the same JSX renders the
 * same tree.
 */
import { createElement, forwardRef, type ReactNode, type Ref } from "react";
import type { Styles, BorderStyle } from "./styles.js";
import type { DOMElement } from "./dom.js";

// --- Box ---

export type BoxProps = Omit<Styles, "textWrap"> & {
  children?: ReactNode;
};

export const Box = forwardRef<DOMElement, BoxProps>(function Box({ children, ...style }, ref) {
  return createElement(
    "ink-box",
    {
      ref: ref as Ref<unknown>,
      style: { flexWrap: "nowrap", flexDirection: "row", flexGrow: 0, flexShrink: 1, ...style },
    },
    children,
  );
});

// --- Text ---

export type TextProps = {
  color?: string;
  backgroundColor?: string;
  dimColor?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  inverse?: boolean;
  wrap?: Styles["wrap"];
  children?: ReactNode;
};

export function Text({
  color,
  backgroundColor,
  dimColor = false,
  bold = false,
  italic = false,
  underline = false,
  strikethrough = false,
  inverse = false,
  wrap = "wrap",
  children,
}: TextProps) {
  if (children === undefined || children === null) {
    return null;
  }
  const style: Styles = {
    color,
    backgroundColor,
    dimColor,
    bold,
    italic,
    underline,
    strikethrough,
    inverse,
    wrap,
  };
  return createElement("ink-text", { style }, children);
}

// --- Newline ---

export type NewlineProps = {
  count?: number;
};

export function Newline({ count = 1 }: NewlineProps) {
  return createElement("ink-text", null, "\n".repeat(count));
}

// --- Spacer ---

export function Spacer() {
  return createElement(Box, { flexGrow: 1 });
}

// --- Static ---

export type StaticProps<T> = {
  items: T[];
  style?: Styles;
  children: (item: T, index: number) => ReactNode;
};

export function Static<T>(props: StaticProps<T>) {
  const { items, children, style } = props;
  const children_ = items.map((item, index) => children(item, index));
  return createElement(
    "ink-box",
    {
      internal_static: true,
      style: { position: "absolute", flexDirection: "column", ...style },
    },
    ...children_,
  );
}

// --- Transform ---

export type TransformProps = {
  transform: (children: string, index: number) => string;
  children?: ReactNode;
};

export function Transform({ transform, children }: TransformProps) {
  if (children === undefined || children === null) {
    return null;
  }
  return createElement("ink-text", { style: {}, internal_transform: transform }, children);
}

export type { BorderStyle };
