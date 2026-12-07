import test from "node:test";
import assert from "node:assert/strict";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  attachRequiredSourceTrace,
  buildDraftPrompt,
  extractYamlBlock,
  mapSkillsBestEffort,
  parseImportedPlaybookDraft,
} from "../src/import-web-draft.js";
import { handleImportWebCommand, parseImportWebArgs, PROMPT_PREVIEW_MAX_CHARS } from "../src/import-web-handlers.js";
import { createBraveSearchAdapter, createSearchProviderFromEnv, normalizeBraveSearchCount, resolveBraveSearchApiKey } from "../src/search-provider.js";
import { htmlToText } from "../src/url-content.js";
import type { PlaybookDefinition } from "../src/types.js";

const skills = new Set(["grill-with-docs", "to-prd", "to-issues"]);

// `String#isWellFormed` is ES2024 and the tsconfig lib targets ES2022, so reach it by name.
const isWellFormed = (value: string): boolean =>
  (value as unknown as { isWellFormed(): boolean }).isWellFormed();

function mockSkillCommands(names: string[]): Pick<ExtensionAPI, "getCommands"> {
  return {
    getCommands: () => names.map((name) => ({
      source: "skill" as const,
      name,
      sourceInfo: {
        path: `/virtual/${name}.md`,
        source: "test",
        scope: "temporary" as const,
        origin: "top-level" as const,
      },
    })),
  };
}

const sampleYaml = `
version: 1
id: imported-flow
name: Imported Flow
entry: grill
skills:
  grill-with-docs:
    role: entry
  to-prd:
    role: internal
steps:
  grill:
    primarySkill: grill-with-docs
    commandHint: "/skill:grill-with-docs"
    doneWhen:
      - Problem is clear.
    transitions:
      - outcome: ready-for-prd
        to: prd
  prd:
    primarySkill: to-prd
    commandHint: "/skill:to-prd"
    doneWhen:
      - PRD exists.
    transitions:
      - outcome: complete
        to: complete
`;

class MockUi {
  notifications: Array<{ message: string; level: string }> = [];
  confirms: string[] = [];
  confirmMessages: string[] = [];
  confirmResults = [true, true];
  selectResult?: string;
  inputResult?: string;

  notify(message: string, level: "info" | "warning" | "error") {
    this.notifications.push({ message, level });
  }

  async confirm(title: string, message: string) {
    this.confirms.push(title);
    this.confirmMessages.push(message);
    return this.confirmResults.shift() ?? false;
  }

  async select(_title: string, options: string[]) {
    return this.selectResult ?? options[0];
  }

  async input(_title: string) {
    return this.inputResult;
  }
}

test("parseImportWebArgs extracts query, urls, and id", () => {
  const parsed = parseImportWebArgs("feature workflow --url https://example.com/a --url https://example.com/b --id imported-flow");
  assert.equal(parsed.query, "feature workflow");
  assert.deepEqual(parsed.urls, ["https://example.com/a", "https://example.com/b"]);
  assert.equal(parsed.id, "imported-flow");
});

test("buildDraftPrompt includes query, skills, and sources", () => {
  const prompt = buildDraftPrompt({
    query: "feature workflow",
    availableSkills: ["grill-with-docs"],
    sources: [{ url: "https://example.com/a", title: "Example", text: "Do step one then step two.", fetchedAt: "2026-07-03T00:00:00.000Z" }],
  });
  assert.match(prompt, /feature workflow/);
  assert.match(prompt, /grill-with-docs/);
  assert.match(prompt, /https:\/\/example.com\/a/);
});

test("parseImportedPlaybookDraft reads fenced yaml and applies target id", () => {
  const definition = parseImportedPlaybookDraft(["```yaml", sampleYaml, "```"].join("\n"), "forced-id");
  assert.equal(definition.id, "forced-id");
  assert.equal(definition.entry, "grill");
});

test("attachRequiredSourceTrace stores provenance metadata", () => {
  const definition = attachRequiredSourceTrace(parseImportedPlaybookDraft(sampleYaml), [
    { url: "https://example.com/a", title: "Example", text: "body", fetchedAt: "2026-07-03T00:00:00.000Z" },
  ]);
  assert.deepEqual(definition.sources, [
    { url: "https://example.com/a", title: "Example", accessedAt: "2026-07-03T00:00:00.000Z" },
  ]);
});

test("parseImportedPlaybookDraft rejects malformed drafts before skill mapping", () => {
  assert.throws(
    () => parseImportedPlaybookDraft("```yaml\nversion: 1\nid: bad\n```"),
    /Imported playbook draft is invalid/,
  );
});

test("mapSkillsBestEffort does not map ambiguous substring skill names", () => {
  const ambiguousSkills = new Set(["read-file"]);
  const definition: PlaybookDefinition = {
    version: 1,
    id: "ambiguous",
    name: "Ambiguous",
    entry: "step",
    skills: { "read-file": { role: "entry" } },
    steps: {
      step: {
        primarySkill: "delete-and-read-file",
        commandHint: "/skill:delete-and-read-file",
        doneWhen: ["ok"],
        transitions: [{ outcome: "complete", to: "complete" }],
      },
    },
  };

  const mapped = mapSkillsBestEffort(definition, ambiguousSkills);
  assert.equal(mapped.definition.steps.step.primarySkill, "delete-and-read-file");
  assert.deepEqual(mapped.missingSkills, ["delete-and-read-file"]);
});
test("mapSkillsBestEffort maps close skill names and reports missing ones", () => {
  const definition: PlaybookDefinition = {
    version: 1,
    id: "mapped",
    name: "Mapped",
    entry: "grill",
    skills: { "to-prd": { role: "internal" } },
    steps: {
      grill: {
        primarySkill: "Grill With Docs",
        commandHint: "/skill:grill-with-docs",
        doneWhen: ["ok"],
        transitions: [{ outcome: "next", to: "prd" }],
      },
      prd: {
        primarySkill: "unknown-skill",
        commandHint: "/skill:unknown-skill",
        doneWhen: ["ok"],
        transitions: [{ outcome: "complete", to: "complete" }],
      },
    },
  };

  const mapped = mapSkillsBestEffort(definition, skills);
  assert.equal(mapped.definition.steps.grill.primarySkill, "grill-with-docs");
  assert.deepEqual(mapped.missingSkills, ["unknown-skill"]);
});

test("createBraveSearchAdapter maps Brave API results", async () => {
  const fetchFn = async () => new Response(JSON.stringify({
    web: {
      results: [
        { url: "https://example.com/a", title: "A", description: "alpha" },
      ],
    },
  }), { status: 200 });

  const adapter = createBraveSearchAdapter("test-key", fetchFn as typeof fetch);
  const results = await adapter.search("feature workflow");
  assert.deepEqual(results, [{ url: "https://example.com/a", title: "A", snippet: "alpha" }]);
});

test("resolveBraveSearchApiKey prefers BRAVE_SEARCH_API_KEY when both keys are set", () => {
  const key = resolveBraveSearchApiKey({
    BRAVE_SEARCH_API_KEY: "preferred-key",
    BRAVE_API_KEY: "fallback-key",
  });
  assert.equal(key, "preferred-key");
});

test("resolveBraveSearchApiKey falls through to BRAVE_API_KEY when BRAVE_SEARCH_API_KEY is blank", () => {
  assert.equal(
    resolveBraveSearchApiKey({ BRAVE_SEARCH_API_KEY: "   ", BRAVE_API_KEY: "fallback-key" }),
    "fallback-key",
  );
  assert.equal(
    resolveBraveSearchApiKey({ BRAVE_SEARCH_API_KEY: "", BRAVE_API_KEY: "fallback-key" }),
    "fallback-key",
  );
});

test("resolveBraveSearchApiKey trims surrounding whitespace from either key", () => {
  assert.equal(resolveBraveSearchApiKey({ BRAVE_SEARCH_API_KEY: "  preferred-key \t" }), "preferred-key");
  assert.equal(resolveBraveSearchApiKey({ BRAVE_API_KEY: "\n fallback-key  " }), "fallback-key");
});

test("createSearchProviderFromEnv returns undefined when no usable Brave key exists", async () => {
  const fetchFn = async () => {
    throw new Error("fetch must not be called without a configured key");
  };
  assert.equal(createSearchProviderFromEnv({}, fetchFn as typeof fetch), undefined);
  assert.equal(
    createSearchProviderFromEnv({ BRAVE_SEARCH_API_KEY: "   ", BRAVE_API_KEY: "\t " }, fetchFn as typeof fetch),
    undefined,
  );
});

test("createBraveSearchAdapter rejects a whitespace-only API key", () => {
  assert.throws(
    () => createBraveSearchAdapter("   "),
    { message: "Brave Search API key is required." },
  );
});

test("createBraveSearchAdapter rejects a blank query before requesting results", async () => {
  const fetchFn = async () => {
    throw new Error("fetch must not be called for a blank query");
  };
  const adapter = createBraveSearchAdapter("test-key", fetchFn as typeof fetch);

  for (const query of ["", "   ", "\t\n "]) {
    await assert.rejects(
      () => adapter.search(query),
      { message: "Brave Search query is required." },
    );
  }
});

test("createBraveSearchAdapter sends the trimmed query and the default count", async () => {
  const requested: string[] = [];
  const fetchFn = async (input: RequestInfo | URL) => {
    requested.push(String(input));
    return new Response(JSON.stringify({ web: { results: [] } }), { status: 200 });
  };
  const adapter = createBraveSearchAdapter("test-key", fetchFn as typeof fetch);

  await adapter.search("  feature workflow \n");

  assert.equal(requested.length, 1);
  const url = new URL(requested[0]);
  assert.equal(url.searchParams.get("q"), "feature workflow");
  assert.equal(url.searchParams.get("count"), "5");
});

test("createBraveSearchAdapter clamps an out-of-range count into the Brave window", async () => {
  const requested: string[] = [];
  const fetchFn = async (input: RequestInfo | URL) => {
    requested.push(String(input));
    return new Response(JSON.stringify({ web: { results: [] } }), { status: 200 });
  };
  const adapter = createBraveSearchAdapter("test-key", fetchFn as typeof fetch);

  const cases: Array<[number, string]> = [[1, "1"], [20, "20"], [0, "1"], [-3, "1"], [50, "20"]];
  for (const [count, expected] of cases) {
    await adapter.search("feature workflow", { count });
    const url = new URL(requested[requested.length - 1]);
    assert.equal(url.searchParams.get("count"), expected, `count ${count}`);
  }
});

test("createBraveSearchAdapter rejects a non-integer count before requesting results", async () => {
  const fetchFn = async () => {
    throw new Error("fetch must not be called for a non-integer count");
  };
  const adapter = createBraveSearchAdapter("test-key", fetchFn as typeof fetch);

  for (const count of [Number.NaN, Number.POSITIVE_INFINITY, 2.5, -0.5]) {
    await assert.rejects(
      () => adapter.search("feature workflow", { count }),
      { message: "Brave Search result count must be an integer between 1 and 20." },
    );
  }
});

test("normalizeBraveSearchCount defaults an omitted count and keeps a valid one", () => {
  assert.equal(normalizeBraveSearchCount(undefined), 5);
  assert.equal(normalizeBraveSearchCount(12), 12);
});

test("htmlToText strips basic markup", () => {
  const text = htmlToText("<html><head><title>T</title></head><body><h1>Hello</h1><p>World</p></body></html>");
  assert.match(text, /Hello/);
  assert.match(text, /World/);
  assert.doesNotMatch(text, /<h1>/);
});

test("handleImportWebCommand skips URL fetch when model drafting is unavailable", async () => {
  const ui = new MockUi();
  const pi = mockSkillCommands(["skill:grill-with-docs"]);
  let fetchCalled = false;

  await handleImportWebCommand(
    pi,
    "--url https://example.com/workflow",
    { cwd: tmpdir(), hasUI: true, ui },
    {
      fetchFn: async () => {
        fetchCalled = true;
        return new Response("body", { status: 200 });
      },
    },
  );

  assert.equal(fetchCalled, false);
  assert.match(ui.notifications.at(-1)?.message ?? "", /Model drafting is unavailable/);
});
test("handleImportWebCommand saves imported draft after model confirmation", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-import-web-"));
  try {
    const ui = new MockUi();
    const pi = mockSkillCommands(["skill:grill-with-docs", "skill:to-prd"]);

    await handleImportWebCommand(
      pi,
      "--url https://example.com/workflow --id imported-flow",
      { cwd, hasUI: true, ui },
      {
        fetchFn: async () => new Response("<html><title>Workflow</title><body><p>Step one then PRD.</p></body></html>", { status: 200 }),
        modelDrafter: {
          draft: async () => ["```yaml", sampleYaml, "```"].join("\n"),
        },
        now: () => "2026-07-03T00:00:00.000Z",
      },
    );

    const saved = await readFile(join(cwd, ".pi/playbooks/imported-flow.yml"), "utf8");
    assert.match(saved, /id: imported-flow/);
    assert.match(saved, /sources:/);
    assert.match(saved, /https:\/\/example.com\/workflow/);
    assert.equal(ui.confirms[0], "Send model-assisted draft request?");
    assert.equal(ui.confirms[1], "Save Imported web playbook draft?");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("handleImportWebCommand blocks save when required skills remain missing", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-import-web-missing-"));
  try {
    const ui = new MockUi();
    const pi = mockSkillCommands(["skill:grill-with-docs"]);

    await handleImportWebCommand(
      pi,
      "--url https://example.com/workflow",
      { cwd, hasUI: true, ui },
      {
        fetchFn: async () => new Response("plain text body", { status: 200 }),
        modelDrafter: {
          draft: async () => extractYamlBlock(sampleYaml),
        },
      },
    );

    const last = ui.notifications.at(-1);
    assert.equal(last?.level, "error");
    assert.match(last?.message ?? "", /missing skill mappings/i);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

const previewUrl = "https://example.test/preview";
const previewFetchedAt = "2026-07-03T00:00:00.000Z";

// The confirmation preview is built from this exact prompt, so its length grows one-for-one
// with the fetched page text and the tests can place a character on the preview boundary.
function draftPromptForText(text: string): string {
  return buildDraftPrompt({
    availableSkills: ["grill-with-docs"],
    sources: [{ url: previewUrl, text, fetchedAt: previewFetchedAt }],
  });
}

async function recordedPreviewBody(pageText: string): Promise<string> {
  const ui = new MockUi();
  ui.confirmResults = [false]; // stop right after the draft prompt preview

  await handleImportWebCommand(
    mockSkillCommands(["skill:grill-with-docs"]),
    `--url ${previewUrl}`,
    { cwd: tmpdir(), hasUI: true, ui },
    {
      fetchFn: async () => new Response(pageText, {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
      modelDrafter: {
        draft: async () => {
          throw new Error("drafting must not run");
        },
      },
      now: () => previewFetchedAt,
    },
  );

  return ui.confirmMessages[0] ?? "";
}

test("handleImportWebCommand backs the draft prompt preview off instead of splitting an emoji", async () => {
  const emoji = "\u{1f642}"; // two UTF-16 units
  const textStart = draftPromptForText("@").indexOf("@");
  const head = "a".repeat(PROMPT_PREVIEW_MAX_CHARS - 1 - textStart); // puts the emoji's high surrogate at the cut

  const preview = await recordedPreviewBody(`${head}${emoji}${"b".repeat(10)}`);

  assert.ok(isWellFormed(preview), "expected no lone surrogate at the cut");
  assert.match(preview, /\n\.\.\.\[truncated\]$/);
  assert.ok(preview.includes(head));
  assert.ok(!preview.includes(emoji), "expected the split emoji to be dropped");
});

test("handleImportWebCommand previews a draft prompt at or under the budget unchanged", async () => {
  const probe = draftPromptForText("@");
  const exact = "a".repeat(PROMPT_PREVIEW_MAX_CHARS - probe.length + 1);
  assert.equal(draftPromptForText(exact).length, PROMPT_PREVIEW_MAX_CHARS);

  for (const pageText of [exact, "Step one then step two."]) {
    const preview = await recordedPreviewBody(pageText);
    assert.doesNotMatch(preview, /\[truncated\]/);
    assert.ok(preview.includes(pageText));
  }
});

// The confirmation body is the only screen that authorizes sending fetched page text to the
// model, so its destination line, preview budget and marker text are pinned here.
const previewDestinationLine = "The following prompt will be sent to the active Pi model:";
const previewMarker = "...[truncated]";

// The body is `destination line`, a blank line, then the preview, so strip the fixed header.
function previewPrompt(body: string): string {
  assert.ok(
    body.startsWith(`${previewDestinationLine}\n\n`),
    "expected the confirm body to open by naming the model destination",
  );
  return body.slice(previewDestinationLine.length + 2);
}

test("handleImportWebCommand names the destination and keeps a long preview inside the budget", async () => {
  const pageText = "x".repeat(PROMPT_PREVIEW_MAX_CHARS);
  const draftPrompt = draftPromptForText(pageText);
  assert.ok(draftPrompt.length > PROMPT_PREVIEW_MAX_CHARS, "expected a prompt long enough to truncate");

  const preview = previewPrompt(await recordedPreviewBody(pageText));

  assert.ok(preview.endsWith(`\n${previewMarker}`), "expected the truncation marker");
  const visible = preview.slice(0, -(previewMarker.length + 1));
  assert.ok(
    visible.length <= PROMPT_PREVIEW_MAX_CHARS,
    `preview showed ${visible.length} units of a ${PROMPT_PREVIEW_MAX_CHARS}-unit budget`,
  );
  // One unit of slack: `truncateWithMarker` backs off when the cut would split a surrogate pair.
  assert.ok(
    visible.length >= PROMPT_PREVIEW_MAX_CHARS - 1,
    "expected the preview to use the whole budget instead of narrowing what the user sees",
  );
  assert.ok(draftPrompt.startsWith(visible), "expected the preview to be the real draft prompt");
});

test("handleImportWebCommand names the destination and omits the marker from a short preview", async () => {
  const preview = previewPrompt(await recordedPreviewBody("Step one then step two."));

  assert.ok(!preview.includes(previewMarker), "expected no truncation marker under the budget");
  assert.ok(preview.length <= PROMPT_PREVIEW_MAX_CHARS);
});
