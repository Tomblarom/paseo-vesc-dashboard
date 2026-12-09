import { previewKeyboardKeySchema, type PreviewKeyboardEvent, type PreviewTextEvent } from "../shared/preview";
import { sendPreviewText } from "./text-input";

interface WebKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface WebInput {
  value: string;
  setAttribute(name: string, value: string): void;
  focus(options: { preventScroll: boolean }): void;
  addEventListener(type: "keydown", listener: (event: WebKeyEvent) => void): void;
  addEventListener(type: "input" | "compositionend", listener: (event: { isComposing?: boolean }) => void): void;
}

interface WebFrame {
  setAttribute(name: string, value: string): void;
  style: { cssText: string };
  contentDocument: {
    body: { appendChild(child: WebInput): void };
    createElement(tag: "textarea"): WebInput;
  } | null;
  remove(): void;
}

interface WebPreviewElement {
  focus(options: { preventScroll: boolean }): void;
  appendChild(frame: WebFrame): void;
  ownerDocument: {
    activeElement: unknown;
    createElement(tag: "iframe"): WebFrame;
  };
}

export interface WebPreviewInput {
  select(): void;
  update(editing: boolean): void;
  remove(): void;
}

export function mountWebPreviewInput(
  web: boolean,
  view: unknown,
  send: (event: PreviewKeyboardEvent | PreviewTextEvent) => void,
): WebPreviewInput | undefined {
  if (!web || !view) return;
  const element = view as WebPreviewElement;
  const document = element.ownerDocument;
  // Paseo handles shortcuts in a capture listener on its window. Use a
  // separate browsing context only while Qt has an editable item focused.
  const frame = document.createElement("iframe");
  frame.setAttribute("title", "Dashboard text input");
  frame.setAttribute("tabindex", "-1");
  frame.style.cssText = "position:absolute;width:1px;height:1px;left:0;top:0;opacity:0;pointer-events:none;border:0";
  element.appendChild(frame);
  const inputDocument = frame.contentDocument;
  if (!inputDocument) {
    frame.remove();
    return;
  }
  const input = inputDocument.createElement("textarea");
  input.setAttribute("aria-label", "Dashboard text input");
  input.setAttribute("autocomplete", "off");
  input.setAttribute("spellcheck", "false");
  inputDocument.body.appendChild(input);

  const focusPreview = () => element.focus({ preventScroll: true });
  let escaped = false;
  let editing = false;
  const flushText = () => {
    const value = input.value;
    input.value = "";
    sendPreviewText(value, send);
  };
  input.addEventListener("input", (event) => {
    if (!event.isComposing) flushText();
  });
  input.addEventListener("compositionend", () => queueMicrotask(flushText));
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      escaped = true;
      focusPreview();
      return;
    }
    const selectAll = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "a";
    // Let the browser and OS deliver paste and composed text as input.
    if (event.altKey || ((event.ctrlKey || event.metaKey) && !selectAll)) return;
    const key = previewKeyboardKeySchema.safeParse(selectAll ? "SelectAll" : event.key);
    if (!key.success) return;
    event.preventDefault();
    send({ phase: "key", key: key.data, shift: event.shiftKey });
  });

  return {
    select() {
      escaped = false;
      focusPreview();
      if (editing) input.focus({ preventScroll: true });
    },
    update(nextEditing) {
      editing = nextEditing;
      if (editing && !escaped && document.activeElement === element) input.focus({ preventScroll: true });
      if (!editing && document.activeElement === frame) focusPreview();
    },
    remove() {
      frame.remove();
    },
  };
}

interface WebDocument {
  addEventListener(type: "keydown", listener: (event: WebKeyEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown", listener: (event: WebKeyEvent) => void, capture: boolean): void;
}

export function onWebEscape(web: boolean, close: () => void): (() => void) | undefined {
  if (!web) return;
  const document = (globalThis as { document?: WebDocument }).document;
  if (!document) return;

  const onKeyDown = (event: WebKeyEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  document.addEventListener("keydown", onKeyDown, true);
  return () => document.removeEventListener("keydown", onKeyDown, true);
}
