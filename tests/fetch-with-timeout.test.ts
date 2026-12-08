import test from "node:test";
import assert from "node:assert/strict";
import { fetchWithTimeout, type FetchLike } from "../src/fetch-with-timeout.js";
import type { FetchLike as SearchProviderFetchLike } from "../src/search-provider.js";

test("fetchWithTimeout forwards an abortable request and returns the response", async () => {
  let receivedSignal: AbortSignal | null | undefined;
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => {
    receivedSignal = init?.signal;
    return new Response("ok", { status: 200 });
  };

  const response = await fetchWithTimeout(fetchFn, "https://example.test", { method: "GET" }, 100);

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(receivedSignal.aborted, false);
});

test("fetchWithTimeout reports a timeout when the request aborts", async () => {
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });

  await assert.rejects(
    () => fetchWithTimeout(fetchFn, "https://example.test", {}, 10),
    /Request timed out after 10ms: https:\/\/example\.test/,
  );
});

test("fetchWithTimeout still reports a timeout when a caller signal is present but never aborts", async () => {
  const caller = new AbortController();
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });

  await assert.rejects(
    () => fetchWithTimeout(fetchFn, "https://example.test", { signal: caller.signal }, 10),
    /Request timed out after 10ms: https:\/\/example\.test/,
  );
});

test("fetchWithTimeout propagates a caller abort instead of reporting a timeout", async () => {
  const caller = new AbortController();
  let receivedSignal: AbortSignal | null | undefined;
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => new Promise((_resolve, reject) => {
    receivedSignal = init?.signal;
    init?.signal?.addEventListener("abort", () => {
      const error = new Error("aborted by caller");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });

  await assert.rejects(
    async () => {
      const pending = fetchWithTimeout(fetchFn, "https://example.test", { signal: caller.signal }, 10_000);
      caller.abort();
      return pending;
    },
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "AbortError");
      assert.doesNotMatch(error.message, /Request timed out/);
      return true;
    },
  );
  assert.ok(receivedSignal instanceof AbortSignal);
  assert.equal(receivedSignal.aborted, true);
});

test("fetchWithTimeout keeps a caller abort when the fetch rejection settles after the timeout fires", async () => {
  // The fetch task may settle its AbortError late, after the timer has fired too.
  // The first source to abort still decides the classification.
  const caller = new AbortController();
  let receivedSignal: AbortSignal | null | undefined;
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => new Promise((_resolve, reject) => {
    receivedSignal = init?.signal;
    init?.signal?.addEventListener("abort", () => {
      setTimeout(() => {
        const error = new Error("aborted by caller");
        error.name = "AbortError";
        reject(error);
      }, 60);
    }, { once: true });
  });

  const pending = fetchWithTimeout(fetchFn, "https://example.test", { signal: caller.signal }, 10);
  caller.abort();

  await assert.rejects(
    () => pending,
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "AbortError");
      assert.doesNotMatch(error.message, /Request timed out/);
      return true;
    },
  );
  assert.equal(receivedSignal?.aborted, true);
});

test("fetchWithTimeout reports a timeout when the timer fires before a caller abort", async () => {
  const caller = new AbortController();
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => {
      setTimeout(() => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, 60);
    }, { once: true });
  });

  const pending = fetchWithTimeout(fetchFn, "https://example.test", { signal: caller.signal }, 10);
  const lateCallerAbort = setTimeout(() => caller.abort(), 40);

  try {
    await assert.rejects(
      () => pending,
      /Request timed out after 10ms: https:\/\/example\.test/,
    );
  } finally {
    clearTimeout(lateCallerAbort);
  }
});

test("fetchWithTimeout cancels immediately when the caller signal is already aborted", async () => {
  const caller = new AbortController();
  caller.abort();
  let sawAbortedSignal = false;
  const fetchFn: FetchLike & SearchProviderFetchLike = async (_input, init) => {
    sawAbortedSignal = init?.signal?.aborted === true;
    const error = new Error("This operation was aborted");
    error.name = "AbortError";
    throw error;
  };

  await assert.rejects(
    () => fetchWithTimeout(fetchFn, "https://example.test", { signal: caller.signal }, 10_000),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.name, "AbortError");
      assert.doesNotMatch(error.message, /Request timed out/);
      return true;
    },
  );
  assert.equal(sawAbortedSignal, true);
});
