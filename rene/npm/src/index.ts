/**
 * Rene — a drop-in, faster Ink.
 *
 * This module exports the exact public surface of Ink (v5). Switching an app
 * from Ink to Rene is an import change only:
 *
 *   import { render, Box, Text, useInput } from "rene";
 *
 * Output is routed through Rene's streaming Rust core, so the same app writes
 * far fewer bytes and never flickers. The low-level core is available at the
 * `rene/core` subpath.
 */

// Entry point
export { render } from "./render";
export type { RenderOptions, Instance } from "./render";

// Components
export { Box, Text, Newline, Spacer, Static, Transform } from "./components";
export type {
  BoxProps,
  TextProps,
  NewlineProps,
  StaticProps,
  TransformProps,
} from "./components";

// Hooks
export {
  useApp,
  useStdin,
  useStdout,
  useStderr,
  useInput,
  useFocus,
  useFocusManager,
} from "./hooks";
export type { Key, UseInputOptions, UseFocusOptions } from "./hooks";

// Utilities & types
export { measureElement } from "./measure";
export type { Dimensions } from "./measure";
export type { DOMElement } from "./dom";
export type { Styles, BorderStyle } from "./styles";
