import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from "./fetch-with-timeout.js";
import type { FetchLike } from "./fetch-with-timeout.js";
import { truncateWithMarker } from "./text-truncate.js";

export interface FetchedUrlContent {
  url: string;
  title?: string;
  text: string;
  fetchedAt: string;
}

const MAX_CONTENT_CHARS = 12_000;

export async function fetchUrlContents(
  urls: string[],
  fetchFn: FetchLike = fetch,
  now: () => string = () => new Date().toISOString(),
): Promise<FetchedUrlContent[]> {
  const unique = [...new Set(urls.map((url) => url.trim()).filter(Boolean))];
  const results: FetchedUrlContent[] = [];

  for (const url of unique) {
    results.push(await fetchUrlContent(url, fetchFn, now));
  }

  return results;
}

export async function fetchUrlContent(
  url: string,
  fetchFn: FetchLike = fetch,
  now: () => string = () => new Date().toISOString(),
): Promise<FetchedUrlContent> {
  const response = await fetchWithTimeout(fetchFn, url, {
    headers: {
      Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8",
      "User-Agent": "pi-skill-playbook-import-web/1.0",
    },
  }, DEFAULT_FETCH_TIMEOUT_MS);

  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (${response.status} ${response.statusText}).`);
  }

  const contentType = response.headers.get("content-type") ?? "";
  const raw = await response.text();
  const title = extractHtmlTitle(raw);
  const text = contentType.includes("html") ? htmlToText(raw) : raw.trim();

  return {
    url,
    title,
    // Single owner of the imported content budget: `htmlToText` only extracts text, so
    // this is the one cut for both the HTML and the plain-text path.
    text: truncateWithMarker(text, MAX_CONTENT_CHARS),
    fetchedAt: now(),
  };
}

const MAX_CODE_POINT = 0x10_ffff;

// Named entities documentation and blog pages use heavily. Add a row here when an import
// leaves another one behind as literal text.
const NAMED_HTML_ENTITIES: ReadonlyMap<string, string> = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["nbsp", " "],
  ["mdash", "\u2014"],
  ["ndash", "\u2013"],
  ["hellip", "\u2026"],
  ["rsquo", "\u2019"],
  ["lsquo", "\u2018"],
  ["ldquo", "\u201c"],
  ["rdquo", "\u201d"],
  ["copy", "\u00a9"],
  ["reg", "\u00ae"],
  ["trade", "\u2122"],
]);

// Decimal (`&#8217;`), hex (`&#x2019;`) and named (`&mdash;`) references, semicolon-terminated
// as the `.replace` chain this replaces required.
const HTML_ENTITY = /&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g;

/**
 * Decode the character references imported page text carries in one pass, so `&amp;mdash;`
 * becomes the literal text `&mdash;` instead of being decoded a second time into an em dash.
 */
function decodeHtmlEntities(text: string): string {
  return text.replace(HTML_ENTITY, (entity, body: string) => {
    if (!body.startsWith("#")) return NAMED_HTML_ENTITIES.get(body.toLowerCase()) ?? entity;
    const codePoint = parseNumericEntity(body);
    return codePoint === undefined ? entity : String.fromCodePoint(codePoint);
  });
}

/**
 * Code point of a `#8217` / `#x2019` entity body, or `undefined` when it is not a usable
 * Unicode scalar value: those stay as written rather than throwing or leaving a lone
 * surrogate that would make the imported text ill-formed.
 */
function parseNumericEntity(body: string): number | undefined {
  const hex = body[1] === "x" || body[1] === "X";
  const codePoint = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > MAX_CODE_POINT) return undefined;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return undefined;
  return codePoint;
}

export function htmlToText(html: string): string {
  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const text = withoutScripts
    .replace(/<\/(p|div|li|h\d|tr)>|<\/?br\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  // Extraction only; `fetchUrlContent` applies the content budget to the result.
  return decodeHtmlEntities(text).replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function extractHtmlTitle(html: string): string | undefined {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match?.[1]?.replace(/\s+/g, " ").trim() || undefined;
}
