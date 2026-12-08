export type FetchLike = typeof fetch;

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

type AbortCause = "caller" | "timeout";

export async function fetchWithTimeout(
  fetchFn: FetchLike,
  url: string | URL,
  init: RequestInit = {},
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const callerSignal = init.signal ?? undefined;

  // Which source aborted first decides how the rejection is classified. The
  // fetch task may settle its AbortError after the other source has fired too,
  // so a "did the timer fire?" flag cannot tell a timeout from a cancellation.
  let abortCause: AbortCause | undefined;
  const recordAbort = (cause: AbortCause): void => {
    abortCause ??= cause;
  };

  const onCallerAbort = (): void => {
    recordAbort("caller");
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      recordAbort("caller");
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const timeout = setTimeout(() => {
    recordAbort("timeout");
    controller.abort();
  }, timeoutMs);

  const signal = callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal;

  try {
    return await fetchFn(url, { ...init, signal });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError" && abortCause === "timeout") {
      throw new Error(`Request timed out after ${timeoutMs}ms: ${String(url)}`);
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}
