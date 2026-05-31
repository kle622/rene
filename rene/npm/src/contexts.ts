/**
 * React contexts backing the Ink-compatible hooks. Names and shapes mirror
 * Ink's so `useApp`/`useStdin`/`useStdout`/`useStderr`/focus hooks behave
 * identically.
 */
import { createContext } from "react";
import type { EventEmitter } from "node:events";

export type AppContextValue = {
  exit: (error?: Error) => void;
};

export const AppContext = createContext<AppContextValue>({
  exit: () => {},
});
AppContext.displayName = "InternalAppContext";

export type StdinContextValue = {
  stdin: NodeJS.ReadStream | undefined;
  internal_eventEmitter?: EventEmitter;
  setRawMode: (value: boolean) => void;
  isRawModeSupported: boolean;
  internal_exitOnCtrlC: boolean;
};

export const StdinContext = createContext<StdinContextValue>({
  stdin: undefined,
  setRawMode: () => {},
  isRawModeSupported: false,
  internal_exitOnCtrlC: true,
});
StdinContext.displayName = "InternalStdinContext";

export type StdoutContextValue = {
  stdout: NodeJS.WriteStream | undefined;
  write: (data: string) => void;
};

export const StdoutContext = createContext<StdoutContextValue>({
  stdout: undefined,
  write: () => {},
});
StdoutContext.displayName = "InternalStdoutContext";

export type StderrContextValue = {
  stderr: NodeJS.WriteStream | undefined;
  write: (data: string) => void;
};

export const StderrContext = createContext<StderrContextValue>({
  stderr: undefined,
  write: () => {},
});
StderrContext.displayName = "InternalStderrContext";

export type FocusContextValue = {
  activeId?: string;
  add: (id: string, options: { autoFocus: boolean }) => void;
  remove: (id: string) => void;
  activate: (id: string) => void;
  deactivate: (id: string) => void;
  enableFocus: () => void;
  disableFocus: () => void;
  focusNext: () => void;
  focusPrevious: () => void;
  focus: (id: string) => void;
};

export const FocusContext = createContext<FocusContextValue>({
  activeId: undefined,
  add: () => {},
  remove: () => {},
  activate: () => {},
  deactivate: () => {},
  enableFocus: () => {},
  disableFocus: () => {},
  focusNext: () => {},
  focusPrevious: () => {},
  focus: () => {},
});
FocusContext.displayName = "InternalFocusContext";
