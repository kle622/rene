// The simplest Rene app — the drop-in promise: this is exactly an Ink app, but
// imported from "rene-tui". Run with:  node hello.mjs
//
// NOTE: a published app would just `import React from "react"` and
// `import { render, Box, Text } from "rene-tui"`. Because this sample runs against
// the *local, unpublished* build, it imports React from Rene's own install so
// both share a single React instance (see _react.mjs).
import { render, Box, Text } from "../npm/dist/index.js";
import { React } from "./_react.mjs";

const h = React.createElement;

const app = h(
  Box,
  { borderStyle: "round", borderColor: "green", paddingX: 2, paddingY: 1 },
  h(
    Text,
    null,
    h(Text, { color: "green", bold: true }, "Hello"),
    " from ",
    h(Text, { color: "cyan", bold: true }, "Rene"),
    " — a drop-in, faster ",
    h(Text, { color: "magenta" }, "Ink"),
  ),
);

// Render once and let the process exit, leaving the frame on screen.
render(app);
