import { DEFAULT_FETCH_TIMEOUT_MS, fetchWithTimeout } from "./fetch-with-timeout.js";
import type { FetchLike } from "./fetch-with-timeout.js";

export type { FetchLike } from "./fetch-with-timeout.js";

export interface SearchResult {
  url: string;
  title: string;
  snippet?: string;
}

export interface SearchProviderAdapter {
  readonly name: string;
  search(query: string, options?: { count?: number }): Promise<SearchResult[]>;
}

const BRAVE_SEARCH_ENDPOINT = "https://api.search.brave.com/res/v1/web/search";
const DEFAULT_BRAVE_SEARCH_COUNT = 5;
const MIN_BRAVE_SEARCH_COUNT = 1;
const MAX_BRAVE_SEARCH_COUNT = 20;

export function resolveBraveSearchApiKey(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.BRAVE_SEARCH_API_KEY?.trim() || env.BRAVE_API_KEY?.trim() || undefined;
}

export function normalizeBraveSearchCount(count: number | undefined): number {
  if (count === undefined) return DEFAULT_BRAVE_SEARCH_COUNT;
  if (!Number.isInteger(count)) {
    throw new Error(
      `Brave Search result count must be an integer between ${MIN_BRAVE_SEARCH_COUNT} and ${MAX_BRAVE_SEARCH_COUNT}.`,
    );
  }
  return Math.min(Math.max(count, MIN_BRAVE_SEARCH_COUNT), MAX_BRAVE_SEARCH_COUNT);
}

export function createBraveSearchAdapter(apiKey: string, fetchFn: FetchLike = fetch): SearchProviderAdapter {
  if (!apiKey.trim()) {
    throw new Error("Brave Search API key is required.");
  }

  return {
    name: "brave",
    async search(query: string, options: { count?: number } = {}): Promise<SearchResult[]> {
      const trimmedQuery = query.trim();
      if (!trimmedQuery) {
        throw new Error("Brave Search query is required.");
      }

      const count = normalizeBraveSearchCount(options.count);
      const url = new URL(BRAVE_SEARCH_ENDPOINT);
      url.searchParams.set("q", trimmedQuery);
      url.searchParams.set("count", String(count));

      const response = await fetchWithTimeout(fetchFn, url, {
        headers: {
          Accept: "application/json",
          "X-Subscription-Token": apiKey,
        },
      }, DEFAULT_FETCH_TIMEOUT_MS);

      if (!response.ok) {
        throw new Error(`Brave Search request failed (${response.status} ${response.statusText}).`);
      }

      const payload = (await response.json()) as {
        web?: { results?: Array<{ url?: string; title?: string; description?: string }> };
      };

      return (payload.web?.results ?? [])
        .filter((result): result is { url: string; title?: string; description?: string } => Boolean(result.url))
        .map((result) => ({
          url: result.url,
          title: result.title?.trim() || result.url,
          snippet: result.description?.trim(),
        }));
    },
  };
}

export function createSearchProviderFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  fetchFn: FetchLike = fetch,
): SearchProviderAdapter | undefined {
  const apiKey = resolveBraveSearchApiKey(env);
  if (!apiKey) return undefined;
  return createBraveSearchAdapter(apiKey, fetchFn);
}
