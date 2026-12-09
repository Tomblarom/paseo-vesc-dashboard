import { PREVIEW_TEXT_CHUNK_SIZE, type PreviewTextEvent } from "../shared/preview";

export function sendPreviewText(text: string, send: (event: PreviewTextEvent) => void): void {
  let chunk = "";
  for (const character of text) {
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\uD800-\uDFFF]/u.test(character)) continue;
    if (chunk.length + character.length > PREVIEW_TEXT_CHUNK_SIZE) {
      send({ phase: "text", text: chunk });
      chunk = "";
    }
    chunk += character;
  }
  if (chunk) send({ phase: "text", text: chunk });
}
