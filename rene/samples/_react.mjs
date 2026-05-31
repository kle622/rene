// Shared React instance for the local samples.
//
// The samples run against the unpublished, on-disk Rene build. To guarantee the
// sample and Rene's internals use the *same* React module instance (mismatched
// copies break hooks/context), we resolve React from Rene's own node_modules
// rather than installing a second copy here. A real, installed consumer just
// does `import React from "react"`.
import { createRequire } from "node:module";

const require = createRequire(new URL("../npm/package.json", import.meta.url));

export const React = require("react");
export default React;
