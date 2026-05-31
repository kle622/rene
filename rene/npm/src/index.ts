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
export { render } from "./render.js";
export type { RenderOptions, Instance } from "./render.js";

// Components
export { Box, Text, Newline, Spacer, Static, Transform } from "./components.js";
export type {
  BoxProps,
  TextProps,
  NewlineProps,
  StaticProps,
  TransformProps,
} from "./components.js";

// Hooks
export {
  useApp,
  useStdin,
  useStdout,
  useStderr,
  useInput,
  useFocus,
  useFocusManager,
} from "./hooks.js";
export type { Key, UseInputOptions, UseFocusOptions } from "./hooks.js";

// Context-value types. Ink exports these as `AppProps`/`StdinProps`/
// `StdoutProps`/`StderrProps` (the shapes `useApp`/`useStd*` return); ours match
// field-for-field, so we re-export them under Ink's public names for drop-in
// type compatibility (`import type { StdinProps } from "rene"`).
export type {
  AppContextValue as AppProps,
  StdinContextValue as StdinProps,
  StdoutContextValue as StdoutProps,
  StderrContextValue as StderrProps,
} from "./contexts.js";

// Utilities & types
export { measureElement } from "./measure.js";
export type { Dimensions } from "./measure.js";
export type { DOMElement } from "./dom.js";
export type { Styles, BorderStyle } from "./styles.js";
