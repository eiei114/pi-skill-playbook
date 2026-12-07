export const TRUNCATION_MARKER = "\n...[truncated]";

/**
 * Cut `text` to `maxChars` UTF-16 units and append `TRUNCATION_MARKER`.
 *
 * Shared by the import-web content budget (`src/url-content.ts`) and the draft-prompt
 * confirmation preview (`src/import-web-handlers.ts`) so both cuts stay code-point safe.
 */
export function truncateWithMarker(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  // Each caller owns its budget and truncates once (`fetchUrlContent` for imported page
  // text, the confirmation preview for the draft prompt), so a marker already present in
  // `text` is page content, not a signal to skip the cut.
  // `slice` cuts on UTF-16 units, so back off by one when the cut would split a
  // surrogate pair and leave a lone high surrogate (half an emoji) in the text.
  const high = text.charCodeAt(maxChars - 1);
  const low = text.charCodeAt(maxChars);
  const splitsPair = high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
  return `${text.slice(0, splitsPair ? maxChars - 1 : maxChars)}${TRUNCATION_MARKER}`;
}
