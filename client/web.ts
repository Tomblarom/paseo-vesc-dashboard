import { Platform } from "react-native";
import { previewKeyboardKeySchema, type PreviewKeyboardEvent } from "../shared/preview";

interface WebKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  defaultPrevented: boolean;
  target: unknown;
  preventDefault(): void;
  stopPropagation(): void;
}

interface WebPreviewElement {
  focus(options: { preventScroll: boolean }): void;
  addEventListener(type: "keydown", listener: (event: WebKeyEvent) => void): void;
  removeEventListener(type: "keydown", listener: (event: WebKeyEvent) => void): void;
}

export function focusWebPreview(view: unknown): void {
  if (Platform.OS === "web") (view as WebPreviewElement | null)?.focus({ preventScroll: true });
}

export function onWebPreviewKey(
  view: unknown,
  send: (event: PreviewKeyboardEvent) => void,
): (() => void) | undefined {
  if (Platform.OS !== "web" || !view) return;
  const element = view as WebPreviewElement;
  const onKeyDown = (event: WebKeyEvent) => {
    if (event.target !== element || event.altKey || event.isComposing || event.defaultPrevented) return;
    const selectAll = (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "a";
    if ((event.ctrlKey || event.metaKey) && !selectAll) return;
    const key = previewKeyboardKeySchema.safeParse(selectAll ? "SelectAll" : event.key);
    if (!key.success) return;
    event.preventDefault();
    event.stopPropagation();
    send({ phase: "key", key: key.data, shift: event.shiftKey });
  };
  element.addEventListener("keydown", onKeyDown);
  return () => element.removeEventListener("keydown", onKeyDown);
}

interface WebDocument {
  addEventListener(type: "keydown", listener: (event: WebKeyEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown", listener: (event: WebKeyEvent) => void, capture: boolean): void;
}

export function onWebEscape(close: () => void): (() => void) | undefined {
  if (Platform.OS !== "web") return;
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
