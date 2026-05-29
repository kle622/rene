/**
 * Ink-compatible hooks. `useApp`/`useStd*` surface their contexts; `useInput`
 * parses stdin into Ink's `(input, key)` shape; `useFocus`/`useFocusManager`
 * drive the focus context. The input key parser covers the common set and is
 * extended toward full parity in a later step.
 */
import { useContext, useEffect, useId, useState } from "react";
import {
  AppContext,
  FocusContext,
  StderrContext,
  StdinContext,
  StdoutContext,
  type AppContextValue,
  type StderrContextValue,
  type StdinContextValue,
  type StdoutContextValue,
} from "./contexts.js";

const ESC = String.fromCharCode(27);
const DEL = String.fromCharCode(127);

export function useApp(): AppContextValue {
  return useContext(AppContext);
}

export function useStdout(): StdoutContextValue {
  return useContext(StdoutContext);
}

export function useStderr(): StderrContextValue {
  return useContext(StderrContext);
}

export function useStdin(): StdinContextValue {
  return useContext(StdinContext);
}

/** The key-modifier object passed to `useInput` handlers. */
export type Key = {
  upArrow: boolean;
  downArrow: boolean;
  leftArrow: boolean;
  rightArrow: boolean;
  pageDown: boolean;
  pageUp: boolean;
  return: boolean;
  escape: boolean;
  ctrl: boolean;
  shift: boolean;
  tab: boolean;
  backspace: boolean;
  delete: boolean;
  meta: boolean;
};

function emptyKey(): Key {
  return {
    upArrow: false,
    downArrow: false,
    leftArrow: false,
    rightArrow: false,
    pageDown: false,
    pageUp: false,
    return: false,
    escape: false,
    ctrl: false,
    shift: false,
    tab: false,
    backspace: false,
    delete: false,
    meta: false,
  };
}

/** Parse a raw stdin chunk into Ink's `(input, key)`. */
export function parseInput(raw: string): { input: string; key: Key } {
  const key = emptyKey();
  let input = raw;

  if (raw === `${ESC}[A`) key.upArrow = true;
  else if (raw === `${ESC}[B`) key.downArrow = true;
  else if (raw === `${ESC}[C`) key.rightArrow = true;
  else if (raw === `${ESC}[D`) key.leftArrow = true;
  else if (raw === `${ESC}[6~`) key.pageDown = true;
  else if (raw === `${ESC}[5~`) key.pageUp = true;
  else if (raw === "\r") key.return = true;
  else if (raw === "\t") key.tab = true;
  else if (raw === `${ESC}[Z`) {
    key.tab = true;
    key.shift = true;
  } else if (raw === DEL || raw === "\b") {
    key.backspace = true;
  } else if (raw === `${ESC}[3~`) {
    key.delete = true;
  } else if (raw === ESC) {
    key.escape = true;
  }

  if (key.upArrow || key.downArrow || key.leftArrow || key.rightArrow) input = "";
  if (key.return || key.tab || key.backspace || key.delete || key.escape) input = "";
  if (key.pageUp || key.pageDown) input = "";

  // Ctrl-letter: bytes 0x01..0x1A map to a..z (excluding the named ones above).
  if (raw.length === 1) {
    const code = raw.codePointAt(0)!;
    if (code <= 0x1a && raw !== "\r" && raw !== "\t" && raw !== "\b") {
      key.ctrl = true;
      input = String.fromCharCode(code + 96);
    }
  }

  // Meta/alt: ESC-prefixed printable (but not a CSI/SS3 sequence).
  if (raw.startsWith(ESC) && raw.length > 1 && !raw.startsWith(`${ESC}[`) && !raw.startsWith(`${ESC}O`)) {
    key.meta = true;
    input = raw.slice(1);
  }

  // Unrecognized CSI/SS3 sequences — Home/End/Insert, F-keys, etc. — are
  // control keys, not printable text. Ink's `Key` has no field for them, so we
  // clear `input` rather than leak the raw escape into the handler.
  if (input === raw && (raw.startsWith(`${ESC}[`) || raw.startsWith(`${ESC}O`))) {
    input = "";
  }

  if (/^[A-Z]$/.test(input)) {
    key.shift = true;
  }

  return { input, key };
}

export type UseInputOptions = {
  isActive?: boolean;
};

export function useInput(
  inputHandler: (input: string, key: Key) => void,
  options: UseInputOptions = {},
): void {
  const { stdin, setRawMode, internal_eventEmitter, internal_exitOnCtrlC } = useStdin();
  const { exit } = useApp();
  const isActive = options.isActive ?? true;

  useEffect(() => {
    if (!isActive) {
      return;
    }
    setRawMode(true);
    return () => {
      setRawMode(false);
    };
  }, [isActive, setRawMode]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const handleData = (data: string) => {
      const { input, key } = parseInput(String(data));
      if (key.ctrl && input === "c" && internal_exitOnCtrlC) {
        exit();
        return;
      }
      inputHandler(input, key);
    };
    const emitter = internal_eventEmitter ?? stdin;
    emitter?.on("input", handleData);
    return () => {
      emitter?.off("input", handleData);
    };
  });
}

export type UseFocusOptions = {
  autoFocus?: boolean;
  isActive?: boolean;
  id?: string;
};

export function useFocus(options: UseFocusOptions = {}): { isFocused: boolean } {
  const { autoFocus = false, isActive = true, id: customId } = options;
  const generatedId = useId();
  const id = customId ?? generatedId;
  const focus = useContext(FocusContext);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    focus.add(id, { autoFocus });
    return () => {
      focus.remove(id);
    };
  }, [id, isActive, autoFocus]);

  useEffect(() => {
    setIsFocused(focus.activeId === id);
  }, [focus.activeId, id]);

  return { isFocused };
}

export function useFocusManager() {
  const focus = useContext(FocusContext);
  return {
    enableFocus: focus.enableFocus,
    disableFocus: focus.disableFocus,
    focusNext: focus.focusNext,
    focusPrevious: focus.focusPrevious,
    focus: focus.focus,
  };
}
