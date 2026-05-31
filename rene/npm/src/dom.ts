/**
 * The host element tree the React reconciler mutates — Rene's analog of a DOM,
 * shaped like Ink's so component/layout code ports directly. Nodes are plain
 * objects; layout (Yoga) and output attach to them in later steps.
 */
import type { Styles } from "./styles.js";

export type ElementName = "ink-root" | "ink-box" | "ink-text" | "ink-virtual-text";

export type NodeNames = ElementName | "#text";

export type DOMNode<T = { nodeName: NodeNames }> = T extends { nodeName: infer U }
  ? U extends "#text"
    ? TextNode
    : DOMElement
  : never;

export type TextNode = {
  nodeName: "#text";
  nodeValue: string;
  yogaNode?: undefined;
  parentNode: DOMElement | undefined;
  style: Styles;
};

export type DOMElement = {
  nodeName: ElementName;
  attributes: Record<string, DOMNodeAttribute>;
  childNodes: DOMNode[];
  parentNode: DOMElement | undefined;
  style: Styles;
  /** `<Static>` content is laid out once and streamed; the reconciler tags it. */
  isStaticDirty?: boolean;
  staticNode?: DOMElement;
  /** `<Transform>`'s per-line text transform. */
  internal_transform?: (children: string, index: number) => string;
  /** Persistent Yoga node: created with the element in the reconciler
   *  (`createInstance`), reused across frames, freed on removal/unmount. */
  yogaNode?: unknown;
  onComputeLayout?: () => void;
  onRender?: () => void;
  onImmediateRender?: () => void;
};

export type DOMNodeAttribute = boolean | string | number;

/** Create an element node. */
export function createNode(nodeName: ElementName): DOMElement {
  return {
    nodeName,
    style: {},
    attributes: {},
    childNodes: [],
    parentNode: undefined,
  };
}

/** Create a text node. */
export function createTextNode(text: string): TextNode {
  return {
    nodeName: "#text",
    nodeValue: text,
    style: {},
    parentNode: undefined,
  };
}

export function appendChildNode(node: DOMElement, childNode: DOMNode): void {
  if (childNode.parentNode) {
    removeChildNode(childNode.parentNode, childNode);
  }
  childNode.parentNode = node;
  node.childNodes.push(childNode);
}

export function insertBeforeNode(node: DOMElement, newChildNode: DOMNode, beforeChildNode: DOMNode): void {
  if (newChildNode.parentNode) {
    removeChildNode(newChildNode.parentNode, newChildNode);
  }
  newChildNode.parentNode = node;
  const index = node.childNodes.indexOf(beforeChildNode);
  if (index >= 0) {
    node.childNodes.splice(index, 0, newChildNode);
    return;
  }
  node.childNodes.push(newChildNode);
}

export function removeChildNode(node: DOMElement, removeNode: DOMNode): void {
  removeNode.parentNode = undefined;
  const index = node.childNodes.indexOf(removeNode);
  if (index >= 0) {
    node.childNodes.splice(index, 1);
  }
}

export function setAttribute(node: DOMElement, key: string, value: DOMNodeAttribute): void {
  node.attributes[key] = value;
}

export function setStyle(node: DOMNode, style: Styles): void {
  node.style = style;
}

export function setTextNodeValue(node: TextNode, text: string): void {
  node.nodeValue = text;
}
