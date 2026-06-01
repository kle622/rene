# Rene

A drop-in, faster [Ink](https://github.com/vadimdemedes/ink) — the same React-for-the-terminal API, backed by a streaming Rust core that writes a fraction of the bytes.

```ts
import { render, Box, Text, useInput } from "rene-tui";
```

```sh
npm install rene-tui react
```

The published npm package is **[`rene-tui`](https://www.npmjs.com/package/rene-tui)**.

## Repository layout

The project lives in [`rene/`](./rene):

- [`rene/crates/rene`](./rene/crates/rene) — the streaming rendering core (Rust)
- [`rene/crates/rene-node`](./rene/crates/rene-node) — the napi-rs native addon
- [`rene/npm`](./rene/npm) — the published, Ink-compatible package (TypeScript, ESM)
- [`rene/harness`](./rene/harness) — comparison + benchmark harness (drives Ink and Rene)
- [`rene/samples`](./rene/samples) — runnable example apps

See **[`rene/README.md`](./rene/README.md)** for the full overview, API surface, benchmarks, and build instructions.

## License

[MIT](./LICENSE) © Kevin Le
