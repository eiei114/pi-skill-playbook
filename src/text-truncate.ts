export const TRUNCATION_MARKER = "\n...[truncated]";

/**
 * Cut `text` to `maxChars` UTF-16 units and append `TRUNCATION_MARKER`.
 *
 * Shared by the import-web content budget (`src/url-content.ts`) and the draft-prompt
 * confirmation preview (`src/import-web-handlers.ts`) so both cuts stay code-point safe.
 */
export function truncateWithMarker(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  // `htmlToText` truncates what it returns, and `fetchUrlContent` truncates again, so an
  // already-marked text is final: slicing it would add a second marker (and, after the
  // surrogate back-off below, keep the first marker's leading newline).
  if (text.endsWith(TRUNCATION_MARKER)) return text;
  // `slice` cuts on UTF-16 units, so back off by one when the cut would split a
  // surrogate pair and leave a lone high surrogate (half an emoji) in the text.
  const high = text.charCodeAt(maxChars - 1);
  const low = text.charCodeAt(maxChars);
  const splitsPair = high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
  return `${text.slice(0, splitsPair ? maxChars - 1 : maxChars)}${TRUNCATION_MARKER}`;
}
