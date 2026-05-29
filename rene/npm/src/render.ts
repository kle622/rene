/**
 * `render(tree, options?)` — the Ink-compatible entry point. Mounts a React
 * tree, and on every commit renders it to terminal output through the streaming
 * core: `<Static>` content is appended to the scrollback transcript (written
 * once), the dynamic frame is set as the live region, and the minimal escape
 * bytes are written to stdout.
 */
import { EventEmitter } from "node:events";
import { createElement, type ReactNode } from "react";
import { App } from "./app.js";
import { RenderCore } from "./core.js";
import { createNode } from "./dom.js";
import { reconciler, type Container } from "./reconciler.js";
import { renderToOutput } from "./output.js";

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

export function render(tree: ReactNode, options: RenderOptions = {}): Instance {
  const stdout = options.stdout ?? process.stdout;
  const stderr = options.stderr ?? process.stderr;
  const stdin = options.stdin ?? process.stdin;
  const exitOnCtrlC = options.exitOnCtrlC ?? true;

  const width = stdout.columns ?? 80;
  const height = stdout.rows ?? 24;
  const core = new RenderCore(width, height);

  const container: Container = {
    node: createNode("ink-root"),
    onRender: () => performRender(),
  };

  let staticCount = 0;
  function performRender(): void {
    const { staticLines, output } = renderToOutput(container.node);
    if (staticLines.length > staticCount) {
      const fresh = staticLines.slice(staticCount);
      core.append(fresh.join("\n") + "\n");
      staticCount = staticLines.length;
    }
    core.setLive(output);
    const buf = core.flush();
    if (buf.length > 0) {
      stdout.write(buf);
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

  const instance: Instance = {
    rerender(node: ReactNode) {
      reconciler.updateContainer(wrap(node), root, null, () => {});
    },
    unmount(error?: Error | number | null) {
      if (isUnmounted) {
        return;
      }
      isUnmounted = true;
      reconciler.updateContainer(null, root, null, () => {});
      if (typeof stdout.off === "function") {
        stdout.off("resize", onResize);
      }
      if (rawModeRefs > 0 && isRawModeSupported) {
        stdin.setRawMode(false);
        stdin.off("data", handleData);
        stdin.pause();
        rawModeRefs = 0;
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

  reconciler.updateContainer(wrap(tree), root, null, () => {});
  return instance;
}
