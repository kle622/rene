/**
 * React reconciler host config: maps React's tree operations onto the Rene DOM.
 * Modeled on Ink's reconciler so component semantics match. On each commit,
 * `resetAfterCommit` asks the container to re-render to the terminal.
 */
import createReconciler from "react-reconciler";
import {
  appendChildNode,
  createNode,
  createTextNode,
  insertBeforeNode,
  removeChildNode,
  setAttribute,
  setStyle,
  setTextNodeValue,
  type DOMElement,
  type DOMNode,
  type ElementName,
  type TextNode,
} from "./dom.js";

type Props = Record<string, unknown>;

/** A container is the root DOM element plus a render callback fired after commit. */
export type Container = {
  node: DOMElement;
  onRender: () => void;
};

const NO_CONTEXT = {};

function applyProps(node: DOMElement, props: Props): void {
  for (const [key, value] of Object.entries(props)) {
    if (key === "children") {
      continue;
    }
    if (key === "style") {
      setStyle(node, (value as DOMElement["style"]) ?? {});
    } else if (key === "internal_transform") {
      node.internal_transform = value as DOMElement["internal_transform"];
    } else if (key === "internal_static") {
      node.staticNode = node;
    } else {
      setAttribute(node, key, value as never);
    }
  }
}

// The HostConfig type varies across react-reconciler versions; the runtime
// tolerates extra/missing fields, so we type the config loosely (params are
// annotated explicitly) and rely on behavior, not the exact type shape.
const hostConfig: any = {
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  isPrimaryRenderer: true,
  noTimeout: -1,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  now: Date.now,

  getRootHostContext: () => NO_CONTEXT,
  getChildHostContext: () => NO_CONTEXT,
  shouldSetTextContent: () => false,
  getPublicInstance: (instance: DOMElement) => instance,
  preparePortalMount: () => {},
  prepareForCommit: () => null,
  resetAfterCommit: (container: Container) => container.onRender(),
  clearContainer: () => false,
  detachDeletedInstance: () => {},
  getCurrentEventPriority: () => 0b0000000000000000000000000010000,
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: () => {},
  afterActiveInstanceBlur: () => {},
  prepareScopeUpdate: () => {},
  getInstanceFromScope: () => null,

  createInstance: (originalType: ElementName, newProps: Props): DOMElement => {
    const node = createNode(originalType);
    applyProps(node, newProps);
    return node;
  },

  createTextInstance: (text: string): TextNode => createTextNode(text),

  appendInitialChild: (parent: DOMElement, child: DOMNode) => appendChildNode(parent, child),
  appendChild: (parent: DOMElement, child: DOMNode) => appendChildNode(parent, child),
  appendChildToContainer: (container: Container, child: DOMNode) =>
    appendChildNode(container.node, child),

  insertBefore: (parent: DOMElement, child: DOMNode, beforeChild: DOMNode) =>
    insertBeforeNode(parent, child, beforeChild),
  insertInContainerBefore: (container: Container, child: DOMNode, beforeChild: DOMNode) =>
    insertBeforeNode(container.node, child, beforeChild),

  removeChild: (parent: DOMElement, child: DOMNode) => removeChildNode(parent, child),
  removeChildFromContainer: (container: Container, child: DOMNode) =>
    removeChildNode(container.node, child),

  finalizeInitialChildren: () => false,
  prepareUpdate: () => true,

  commitUpdate: (node: DOMElement, _payload: unknown, _type: ElementName, _oldProps: Props, newProps: Props) =>
    applyProps(node, newProps),

  commitTextUpdate: (textInstance: TextNode, _oldText: string, newText: string) =>
    setTextNodeValue(textInstance, newText),

  resetTextContent: () => {},
  commitMount: () => {},
  hideInstance: () => {},
  hideTextInstance: () => {},
  unhideInstance: () => {},
  unhideTextInstance: () => {},
};

export const reconciler = createReconciler(hostConfig);
