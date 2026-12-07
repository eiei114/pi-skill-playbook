import test from "node:test";
import assert from "node:assert/strict";
import { htmlToText, fetchUrlContent, fetchUrlContents } from "../src/url-content.js";

const MAX_CONTENT_CHARS = 12_000;

// `String#isWellFormed` is ES2024 and the tsconfig lib targets ES2022, so reach it by name.
const isWellFormed = (value: string): boolean =>
  (value as unknown as { isWellFormed(): boolean }).isWellFormed();

test("htmlToText removes script and style blocks", () => {
  const html = `
    <html>
      <head>
        <style>body { color: red; }</style>
        <script>alert("x")</script>
      </head>
      <body>
        <p>Hello</p>
        <script type="text/javascript">console.log("y")</script>
        <style>.x{}</style>
        <p>World</p>
      </body>
    </html>
  `;
  const text = htmlToText(html);
  assert.match(text, /Hello/);
  assert.match(text, /World/);
  assert.doesNotMatch(text, /alert/);
  assert.doesNotMatch(text, /console\.log/);
  assert.doesNotMatch(text, /color:\s*red/);
  assert.doesNotMatch(text, /<script|<style/i);
});

test("htmlToText strips tags and decodes entities", () => {
  const html = "<div>&amp; &lt;tag&gt; &quot;hi&quot; &#39;bye&#39; &nbsp;space</div>";
  const text = htmlToText(html);
  assert.equal(text, "& <tag> \"hi\" 'bye' space");
});

test("htmlToText decodes decimal and hex numeric entities", () => {
  assert.equal(
    htmlToText("<p>The team&#8217;s goal &mdash; ship faster&hellip;</p>"),
    "The team\u2019s goal \u2014 ship faster\u2026",
  );
  assert.equal(htmlToText("<p>&#x2019;&#X2019;&#39;</p>"), "\u2019\u2019'");
});

test("htmlToText leaves unusable numeric entities as written", () => {
  // Out of range, a surrogate (would leave the text ill-formed), zero, and a malformed body.
  const html = "<p>&#x110000; &#xD800; &#0; &#xZZ;</p>";
  assert.equal(htmlToText(html), "&#x110000; &#xD800; &#0; &#xZZ;");
});

test("htmlToText decodes every named entity in the table, in either case", () => {
  const named: [entity: string, decoded: string][] = [
    ["&amp;", "&"],
    ["&lt;", "<"],
    ["&gt;", ">"],
    ["&quot;", '"'],
    ["&nbsp;", " "],
    ["&mdash;", "\u2014"],
    ["&ndash;", "\u2013"],
    ["&hellip;", "\u2026"],
    ["&rsquo;", "\u2019"],
    ["&lsquo;", "\u2018"],
    ["&ldquo;", "\u201c"],
    ["&rdquo;", "\u201d"],
    ["&copy;", "\u00a9"],
    ["&reg;", "\u00ae"],
    ["&trade;", "\u2122"],
  ];
  for (const [entity, decoded] of named) {
    assert.equal(htmlToText(`<p>a${entity}b</p>`), `a${decoded}b`, entity);
    assert.equal(htmlToText(`<p>a${entity.toUpperCase()}b</p>`), `a${decoded}b`, entity.toUpperCase());
  }
});

test("htmlToText leaves unknown named entities as written", () => {
  assert.equal(htmlToText("<p>&bogus; &mdash &times;</p>"), "&bogus; &mdash &times;");
});

test("htmlToText decodes an astral numeric entity as one well-formed code point", () => {
  const rocket = "\u{1f680}";
  const text = htmlToText("<p>ship &#x1F680; now &#128640;</p>");
  assert.equal(text, `ship ${rocket} now ${rocket}`);
  assert.ok(isWellFormed(text), "expected no lone surrogate from a decoded astral code point");
  assert.deepEqual([...text].filter((codePoint) => codePoint === rocket), [rocket, rocket]);
});

test("htmlToText decodes each character reference once", () => {
  assert.equal(htmlToText("<p>&amp;mdash; &amp;#8217;</p>"), "&mdash; &#8217;");
});

test("htmlToText inserts newlines for block-level closing tags", () => {
  const html = [
    "<p>p</p>",
    "<div>div</div>",
    "<ul><li>li</li></ul>",
    "<h1>h1</h1><h2>h2</h2><h3>h3</h3><h4>h4</h4><h5>h5</h5><h6>h6</h6>",
    "a<br>b",
    "<table><tr><td>t</td></tr></table><p>end</p>",
  ].join("");
  const text = htmlToText(html);
  assert.match(text, /p\n/);
  assert.match(text, /div\n/);
  assert.match(text, /li\n/);
  assert.match(text, /h1\n/);
  assert.match(text, /h2\n/);
  assert.match(text, /h3\n/);
  assert.match(text, /h4\n/);
  assert.match(text, /h5\n/);
  assert.match(text, /h6\n/);
  assert.match(text, /a\nb/);
  assert.equal(htmlToText("a<br>b"), "a\nb");
  assert.equal(htmlToText("a<br/>b<br />c"), "a\nb\nc");
  assert.equal(htmlToText('a<br class="break">b'), "a\nb");
  assert.equal(htmlToText("a<bravo>b</bravo>c"), "a b c");
  assert.match(text, /t\n/);
  assert.doesNotMatch(text, /<\w/);
});

test("htmlToText extracts long content without truncating; the budget belongs to fetchUrlContent", () => {
  const long = "word ".repeat(4000); // ~20000 chars before normalization effects
  const text = htmlToText(`<body>${long}</body>`);
  assert.ok(text.length > MAX_CONTENT_CHARS, "expected the full extracted text");
  assert.doesNotMatch(text, /\[truncated\]/);
  assert.ok(text.startsWith(long.slice(0, 50).trim()));
});

test("fetchUrlContent truncates over-budget HTML exactly once with one marker", async () => {
  const long = "word ".repeat(4000); // ~20000 chars before normalization effects
  const fetchFn = async () => new Response(`<body>${long}</body>`, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

  const result = await fetchUrlContent("https://example.test/long-html", fetchFn as typeof fetch);
  assert.match(result.text, /\n\.\.\.\[truncated\]$/);
  assert.equal((result.text.match(/\[truncated\]/g) ?? []).length, 1);
  assert.equal(result.text.length, MAX_CONTENT_CHARS + "\n...[truncated]".length);
  assert.ok(result.text.startsWith(long.slice(0, 50).trim()));
});

test("fetchUrlContent backs the HTML truncation cut off instead of splitting an emoji", async () => {
  const emoji = "\u{1f642}"; // two UTF-16 units
  const head = "a".repeat(MAX_CONTENT_CHARS - 1); // puts the emoji's high surrogate at the cut
  const body = `<body>${head}${emoji}${"b".repeat(10)}</body>`;
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

  const result = await fetchUrlContent("https://example.test/html-emoji-split", fetchFn as typeof fetch);
  assert.ok(isWellFormed(result.text), "expected no lone surrogate at the cut");
  assert.match(result.text, /\n\.\.\.\[truncated\]$/);
  assert.equal((result.text.match(/\[truncated\]/g) ?? []).length, 1);
  assert.equal(result.text.length, MAX_CONTENT_CHARS - 1 + "\n...[truncated]".length);
  assert.ok(result.text.startsWith(head));
  assert.ok(!result.text.includes(emoji), "expected the split emoji to be dropped");
});

test("fetchUrlContent keeps an HTML emoji whose pair ends exactly at the budget", async () => {
  const emoji = "\u{1f642}";
  const head = "a".repeat(MAX_CONTENT_CHARS - 2); // the low surrogate is the last unit in budget
  const body = `<body>${head}${emoji}${"b".repeat(10)}</body>`;
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

  const result = await fetchUrlContent("https://example.test/html-emoji-exact", fetchFn as typeof fetch);
  assert.ok(isWellFormed(result.text), "expected no lone surrogate at the cut");
  assert.equal((result.text.match(/\[truncated\]/g) ?? []).length, 1);
  assert.equal(result.text.length, MAX_CONTENT_CHARS + "\n...[truncated]".length);
  assert.ok(result.text.startsWith(`${head}${emoji}`));
});

test("fetchUrlContent throws on non-OK responses with status text", async () => {
  const fetchFn = async () => new Response("nope", { status: 404, statusText: "Not Found" });
  await assert.rejects(
    () => fetchUrlContent("https://example.test/missing", fetchFn as typeof fetch),
    /Failed to fetch https:\/\/example\.test\/missing \(404 Not Found\)\./,
  );
});

test("fetchUrlContent returns trimmed non-HTML content without HTML parsing and extracts title from raw", async () => {
  const body = "  <p>Hello &amp; World</p>  ";
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

  const result = await fetchUrlContent("https://example.test/plain", fetchFn as typeof fetch, () => "2026-01-02T00:00:00.000Z");

  assert.equal(result.url, "https://example.test/plain");
  assert.equal(result.text, "<p>Hello &amp; World</p>");
  assert.equal(result.title, undefined);
  assert.equal(result.fetchedAt, "2026-01-02T00:00:00.000Z");
});

test("fetchUrlContent parses HTML content and extracts title", async () => {
  const html = `
    <html>
      <head><title>  Example   Title  </title></head>
      <body><h1>Hi</h1><p>There &amp; back</p></body>
    </html>
  `;
  const fetchFn = async () => new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

  const result = await fetchUrlContent("https://example.test/page", fetchFn as typeof fetch, () => "2026-01-03T00:00:00.000Z");

  assert.equal(result.title, "Example Title");
  assert.match(result.text, /Hi/);
  assert.match(result.text, /There & back/);
  assert.doesNotMatch(result.text, /<h1>/);
  assert.equal(result.fetchedAt, "2026-01-03T00:00:00.000Z");
});

test("fetchUrlContent truncates fetched content with marker", async () => {
  const long = "a".repeat(MAX_CONTENT_CHARS + 200);
  const fetchFn = async () => new Response(long, {
    status: 200,
    headers: { "content-type": "text/plain" },
  });

  const result = await fetchUrlContent("https://example.test/long", fetchFn as typeof fetch);
  assert.match(result.text, /\n\.\.\.\[truncated\]$/);
  assert.equal(result.text.length, MAX_CONTENT_CHARS + "\n...[truncated]".length);
});

test("fetchUrlContent backs the truncation cut off instead of splitting an emoji", async () => {
  const emoji = "\u{1f642}"; // two UTF-16 units
  const body = `${"a".repeat(MAX_CONTENT_CHARS - 1)}${emoji}${"b".repeat(10)}`;
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/plain" },
  });

  const result = await fetchUrlContent("https://example.test/emoji", fetchFn as typeof fetch);
  assert.ok(isWellFormed(result.text), "expected no lone surrogate at the cut");
  assert.match(result.text, /\n\.\.\.\[truncated\]$/);
  assert.equal(result.text.length, MAX_CONTENT_CHARS - 1 + "\n...[truncated]".length);
});

test("fetchUrlContent still cuts plain text that itself ends with the truncation marker", async () => {
  const body = `${"a".repeat(MAX_CONTENT_CHARS + 200)}\n...[truncated]`;
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/plain" },
  });

  const result = await fetchUrlContent("https://example.test/quoted-marker", fetchFn as typeof fetch);
  // The suffix is page content, not proof of a prior cut: the budget still applies.
  assert.match(result.text, /\n\.\.\.\[truncated\]$/);
  assert.equal((result.text.match(/\[truncated\]/g) ?? []).length, 1);
  assert.equal(result.text.length, MAX_CONTENT_CHARS + "\n...[truncated]".length);
  assert.equal(result.text, `${"a".repeat(MAX_CONTENT_CHARS)}\n...[truncated]`);
});

test("fetchUrlContent still cuts HTML whose own text ends with the truncation marker", async () => {
  const body = `<body>${"a".repeat(MAX_CONTENT_CHARS + 200)}\n...[truncated]</body>`;
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

  const result = await fetchUrlContent("https://example.test/html-quoted-marker", fetchFn as typeof fetch);
  assert.match(result.text, /\n\.\.\.\[truncated\]$/);
  assert.equal((result.text.match(/\[truncated\]/g) ?? []).length, 1);
  assert.equal(result.text.length, MAX_CONTENT_CHARS + "\n...[truncated]".length);
});

test("fetchUrlContent returns content ending exactly at the budget unchanged", async () => {
  const body = "a".repeat(MAX_CONTENT_CHARS);
  const fetchFn = async () => new Response(body, {
    status: 200,
    headers: { "content-type": "text/plain" },
  });

  assert.equal(htmlToText(body), body);
  const result = await fetchUrlContent("https://example.test/exact", fetchFn as typeof fetch);
  assert.equal(result.text, body);
  assert.doesNotMatch(result.text, /\[truncated\]/);
});

test("fetchUrlContents returns empty array for empty URL lists", async () => {
  const fetchFn = async () => {
    throw new Error("should not fetch");
  };
  const results = await fetchUrlContents([], fetchFn as typeof fetch);
  assert.deepEqual(results, []);
});

test("fetchUrlContents de-duplicates and trims URLs", async () => {
  const calls: string[] = [];
  const fetchFn = async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    return new Response(`<html><title>${url}</title><body>ok</body></html>`, {
      status: 200,
      headers: { "content-type": "text/html" },
    });
  };

  const results = await fetchUrlContents(
    [" https://example.test/a ", "https://example.test/a", "", "https://example.test/b", "https://example.test/b"],
    fetchFn as typeof fetch,
    () => "2026-01-04T00:00:00.000Z",
  );

  assert.deepEqual(calls, ["https://example.test/a", "https://example.test/b"]);
  assert.equal(results.length, 2);
  assert.deepEqual(results.map((r) => r.url), ["https://example.test/a", "https://example.test/b"]);
});
