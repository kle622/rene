/**
 * `render(tree, options?)` — the Ink-compatible entry point. Mounts a React
 * tree, and on every commit renders it to terminal output through the streaming
 * core: `<Static>` content is appended to the scrollback transcript (written
 * once), the dynamic frame is set as the live region, and the minimal escape
 * bytes are written to stdout.
 */
import { EventEmitter } from "node:events";
import { format } from "node:util";
import { createElement, type ReactNode } from "react";
import { App } from "./app.js";
import { RenderCore } from "./core.js";
import { createNode } from "./dom.js";
import { reconciler, type Container } from "./reconciler.js";
import { renderToOutput } from "./output.js";
import { createContainerYoga, freeYogaNode, liveCellsToString } from "./layout.js";
import { setColorDepth } from "./ansi.js";

export type RenderOptions = {
  stdout?: NodeJS.WriteStream;
  stdin?: NodeJS.ReadStream;
  stderr?: NodeJS.WriteStream;
  exitOnCtrlC?: boolean;
  patchConsole?: boolean;
  debug?: boolean;
};

export type Instance = {
  rerender: (tree: ReactNode) => void;
  unmount: (error?: Error | number | null) => void;
  waitUntilExit: () => Promise<void>;
  clear: () => void;
  cleanup: () => void;
};

export function render(tree: ReactNode, options: RenderOptions | NodeJS.WriteStream = {}): Instance {
  // Ink accepts a WriteStream as the second argument as shorthand for
  // `{ stdout: stream }`; a RenderOptions object never has a `write` method.
  const opts: RenderOptions =
    typeof (options as NodeJS.WriteStream).write === "function"
      ? { stdout: options as NodeJS.WriteStream }
      : (options as RenderOptions);
  const stdout = opts.stdout ?? process.stdout;
  const stderr = opts.stderr ?? process.stderr;
  const stdin = opts.stdin ?? process.stdin;
  const exitOnCtrlC = opts.exitOnCtrlC ?? true;
  const patchConsoleOption = opts.patchConsole ?? true;
  const debug = opts.debug ?? false;

  const width = stdout.columns ?? 80;
  const height = stdout.rows ?? 24;
  const core = new RenderCore(width, height);

  // Downsample colors to the terminal's capability (truecolor → 256 → 16),
  // matching Ink/chalk. Defaults to truecolor when the stream can't report.
  const stdoutAny = stdout as unknown as { getColorDepth?: () => number };
  setColorDepth(typeof stdoutAny.getColorDepth === "function" ? stdoutAny.getColorDepth() : 24);

  const container: Container = {
    node: createNode("ink-root"),
    onRender: () => performRender(),
  };
  // The container's persistent Yoga root (a column flex root). Children's
  // persistent Yoga nodes are inserted/removed by the reconciler; this root
  // is laid out once per commit and freed on unmount.
  container.node.yogaNode = createContainerYoga();

  let staticCount = 0;
  let lastFrameRows = 0;
  function performRender(): void {
    // During unmount React commits an empty tree; don't render it — Ink leaves
    // the final frame on screen rather than erasing it.
    if (isUnmounted) {
      return;
    }
    const { staticLines, live } = renderToOutput(container.node, core.width);
    lastFrameRows = live.rows;
    if (staticLines.length > staticCount) {
      const fresh = staticLines.slice(staticCount);
      core.append(fresh.join("\n") + "\n");
      staticCount = staticLines.length;
    }
    core.setLiveCells(live.text, live.glyphOffsets, live.rowLengths, live.styleTable, live.styleIndex);
    if (debug) {
      // Debug mode: write the full plain frame each render (no ANSI diffing),
      // which is convenient for snapshotting/inspection. We still advance the
      // core's state via flush so transcript/scroll bookkeeping stays correct.
      core.flush();
      stdout.write(liveCellsToString(live) + "\n");
      return;
    }
    const buf = core.flush();
    if (buf.length > 0) {
      stdout.write(buf);
    }
  }

  // patchConsole: route console.* output above the live region by appending it
  // to the scrollback transcript (matching Ink, where logs scroll into history
  // above the UI). Restored on unmount.
  type ConsoleMethod = "log" | "info" | "warn" | "error" | "debug" | "dir" | "trace";
  const consoleMethods: ConsoleMethod[] = ["log", "info", "warn", "error", "debug", "dir", "trace"];
  const originalConsole: Partial<Record<ConsoleMethod, (...args: unknown[]) => void>> = {};
  function patchConsole(): void {
    if (!patchConsoleOption) {
      return;
    }
    for (const method of consoleMethods) {
      originalConsole[method] = console[method] as (...args: unknown[]) => void;
      console[method] = (...args: unknown[]) => {
        core.append(format(...args) + "\n");
        performRender();
      };
    }
  }
  function restoreConsole(): void {
    for (const method of consoleMethods) {
      const original = originalConsole[method];
      if (original) {
        console[method] = original as never;
      }
    }
  }

  // stdin → input event bus, with raw-mode refcounting so the process is not
  // kept alive when no component is listening.
  const eventEmitter = new EventEmitter();
  let rawModeRefs = 0;
  const handleData = (data: Buffer | string) => {
    eventEmitter.emit("input", typeof data === "string" ? data : data.toString("utf8"));
  };
  const isRawModeSupported = Boolean(stdin?.isTTY);
  const setRawMode = (value: boolean): void => {
    if (!isRawModeSupported || typeof stdin.setRawMode !== "function") {
      return;
    }
    if (value) {
      rawModeRefs += 1;
      if (rawModeRefs === 1) {
        stdin.setRawMode(true);
        stdin.on("data", handleData);
        stdin.resume();
      }
    } else {
      rawModeRefs = Math.max(0, rawModeRefs - 1);
      if (rawModeRefs === 0) {
        stdin.setRawMode(false);
        stdin.off("data", handleData);
        stdin.pause();
      }
    }
  };

  let isUnmounted = false;
  let resolveExit: () => void = () => {};
  let rejectExit: (error: Error) => void = () => {};
  const exitPromise = new Promise<void>((resolve, reject) => {
    resolveExit = resolve;
    rejectExit = reject;
  });

  const root = reconciler.createContainer(
    container,
    0, // legacy (synchronous) root
    null,
    false,
    null,
    "",
    (error: Error) => stderr.write(String(error?.stack ?? error) + "\n"),
    null,
  );

  function wrap(node: ReactNode): ReactNode {
    return createElement(App, {
      stdout,
      stderr,
      stdin: isRawModeSupported ? stdin : undefined,
      exitOnCtrlC,
      onExit: (error?: Error) => instance.unmount(error ?? null),
      eventEmitter,
      setRawMode,
      isRawModeSupported,
      children: node,
    });
  }

  const onResize = () => {
    core.resize(stdout.columns ?? width, stdout.rows ?? height);
    performRender();
  };
  if (typeof stdout.on === "function") {
    stdout.on("resize", onResize);
  }

  // Commit a tree, surfacing a synchronous render error by unmounting and
  // rejecting waitUntilExit() (the sync root throws out of updateContainer when
  // a component throws with no error boundary).
  function commit(node: ReactNode | null): void {
    try {
      reconciler.updateContainer(node, root, null, () => {});
    } catch (error) {
      instance.unmount(error instanceof Error ? error : new Error(String(error)));
    }
  }

  const instance: Instance = {
    rerender(node: ReactNode) {
      commit(wrap(node));
    },
    unmount(error?: Error | number | null) {
      if (isUnmounted) {
        return;
      }
      isUnmounted = true;
      restoreConsole();
      try {
        reconciler.updateContainer(null, root, null, () => {});
      } catch {
        /* tree may be in an error state; ignore unmount errors */
      }
      // Children's Yoga nodes were freed as the reconciler removed them above;
      // free the persistent container root last (no double-free of children).
      if (container.node.yogaNode) {
        freeYogaNode(container.node.yogaNode);
        container.node.yogaNode = undefined;
      }
      if (typeof stdout.off === "function") {
        stdout.off("resize", onResize);
      }
      if (rawModeRefs > 0 && isRawModeSupported) {
        stdin.setRawMode(false);
        stdin.off("data", handleData);
        stdin.pause();
        rawModeRefs = 0;
      }
      // Leave the final frame on screen (Ink does not erase on exit) and drop
      // the cursor onto a fresh line below it so the next prompt is clean.
      if (lastFrameRows > 0) {
        stdout.write("\r\n");
      }
      if (error instanceof Error) {
        rejectExit(error);
      } else {
        resolveExit();
      }
    },
    waitUntilExit() {
      return exitPromise;
    },
    clear() {
      stdout.write(String.fromCharCode(27) + "[2J" + String.fromCharCode(27) + "[H");
    },
    cleanup() {
      if (typeof stdout.off === "function") {
        stdout.off("resize", onResize);
      }
    },
  };

  patchConsole();
  commit(wrap(tree));
  return instance;
}
