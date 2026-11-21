import { Platform } from "react-native";

interface WebKeyEvent {
  key: string;
  preventDefault(): void;
  stopPropagation(): void;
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
