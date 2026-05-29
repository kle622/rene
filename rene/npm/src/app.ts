/**
 * Internal root component: wraps the user's tree in the context providers that
 * back the hooks. Focus is provided minimally here (full navigation lands with
 * the focus hooks); App/Stdin/Stdout/Stderr are fully wired so `useApp`,
 * `useInput`, and `useStd*` work.
 */
import { createElement, useMemo, useState, type ReactNode } from "react";
import type { EventEmitter } from "node:events";
import {
  AppContext,
  FocusContext,
  StderrContext,
  StdinContext,
  StdoutContext,
} from "./contexts.js";

export type AppProps = {
  children: ReactNode;
  stdout: NodeJS.WriteStream;
  stderr: NodeJS.WriteStream;
  stdin: NodeJS.ReadStream | undefined;
  exitOnCtrlC: boolean;
  onExit: (error?: Error) => void;
  eventEmitter: EventEmitter;
  setRawMode: (value: boolean) => void;
  isRawModeSupported: boolean;
};

export function App(props: AppProps) {
  const { children, stdout, stderr, stdin, exitOnCtrlC, onExit, eventEmitter, setRawMode, isRawModeSupported } =
    props;

  const [focusables, setFocusables] = useState<Array<{ id: string; isActive: boolean }>>([]);
  const [activeId, setActiveId] = useState<string | undefined>(undefined);

  const appValue = useMemo(() => ({ exit: onExit }), [onExit]);

  const stdoutValue = useMemo(
    () => ({ stdout, write: (data: string) => stdout.write(data) }),
    [stdout],
  );
  const stderrValue = useMemo(
    () => ({ stderr, write: (data: string) => stderr.write(data) }),
    [stderr],
  );
  const stdinValue = useMemo(
    () => ({
      stdin,
      internal_eventEmitter: eventEmitter,
      setRawMode,
      isRawModeSupported,
      internal_exitOnCtrlC: exitOnCtrlC,
    }),
    [stdin, eventEmitter, setRawMode, isRawModeSupported, exitOnCtrlC],
  );

  const focusValue = useMemo(
    () => ({
      activeId,
      add: (id: string, { autoFocus }: { autoFocus: boolean }) => {
        setFocusables((prev) => [...prev, { id, isActive: true }]);
        if (autoFocus) {
          setActiveId((current) => current ?? id);
        }
      },
      remove: (id: string) => {
        setFocusables((prev) => prev.filter((f) => f.id !== id));
        setActiveId((current) => (current === id ? undefined : current));
      },
      activate: () => {},
      deactivate: () => {},
      enableFocus: () => {},
      disableFocus: () => {},
      focusNext: () => {
        setActiveId((current) => {
          const ids = focusables.map((f) => f.id);
          if (ids.length === 0) return current;
          const idx = current ? ids.indexOf(current) : -1;
          return ids[(idx + 1) % ids.length];
        });
      },
      focusPrevious: () => {
        setActiveId((current) => {
          const ids = focusables.map((f) => f.id);
          if (ids.length === 0) return current;
          const idx = current ? ids.indexOf(current) : 0;
          return ids[(idx - 1 + ids.length) % ids.length];
        });
      },
      focus: (id: string) => setActiveId(id),
    }),
    [activeId, focusables],
  );

  return createElement(
    AppContext.Provider,
    { value: appValue },
    createElement(
      StdoutContext.Provider,
      { value: stdoutValue },
      createElement(
        StderrContext.Provider,
        { value: stderrValue },
        createElement(
          StdinContext.Provider,
          { value: stdinValue },
          createElement(FocusContext.Provider, { value: focusValue }, children),
        ),
      ),
    ),
  );
}
