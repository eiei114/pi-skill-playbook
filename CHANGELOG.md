# Changelog

## Unreleased

### Changed

- Bump package version to `1.5.24` for caller-abort preservation in `fetchWithTimeout`.

- Preserve caller abort signals in `fetchWithTimeout`: `src/fetch-with-timeout.ts` always replaced the request signal with its own timeout controller, so a caller that passed `init.signal` had it silently discarded. The helper now combines the caller signal with the timeout controller via `AbortSignal.any` and classifies the failure by whichever source aborted first, so the request aborts on either timeout or caller cancellation, including a signal that is already aborted before the call; a timeout still throws the existing `Request timed out after <ms>ms: <url>` error, and a caller-triggered abort propagates the original abort/cancellation error instead of being reported as a timeout, even when the fetch task settles its `AbortError` only after the timeout timer has also fired. No dependency added. Today's callers (`src/search-provider.ts`, `src/url-content.ts`) pass no `signal`, so this gives the helper standard fetch abort semantics for them and for future callers rather than changing any existing cancellation flow. `tests/fetch-with-timeout.test.ts` adds cases for a mid-flight caller abort, an already-aborted caller signal, a timeout with a silent caller signal present, and both abort orderings, alongside the existing timeout coverage.

- Pin the Pi SDK development/test packages to 1.8.0 and re-verify this extension's real-host import-web, handled-error, reload, and native-shell behavior against the actual Pi host. 1.8.0 changes `getShellConfig()` shell-command transport, `SessionManager.open()` default session directories and OpenRouter's image API names, and adds `pi.appendUsage()`, the stateless MCP `2026-07-28` revision and `modelRegistry.classify()` decision models; this package calls none of those APIs, so no code change is needed. `docs/pi-sdk-compatibility.md` and the curated `docs/verification/pi-sdk-smoke.json` now record the 1.8.0 observations instead of the 1.7.0 ones. Not released on its own; ships with the next version bump.

- Bump package version to `1.5.23` for Brave Search request input validation.

- Validate the Brave Search query and result count before requesting results: `createBraveSearchAdapter().search()` in `src/search-provider.ts` forwarded both inputs to the API exactly as given, so a whitespace-only query left the machine as a useless `q=%20%20%20` request and any `count` reached the URL through `String(count)` — `0`, `-3`, `2.5`, `NaN` and `1e3` all produced a `count` parameter Brave cannot honour. The query is now trimmed first, and a query that is empty after trimming rejects with `Brave Search query is required.` before `fetchWithTimeout()` is called; the trimmed text is what goes into `q`. The new pure `normalizeBraveSearchCount()` keeps the default of 5 when `count` is omitted, rejects a value that is not an integer (`NaN`, `Infinity`, `2.5`) with `Brave Search result count must be an integer between 1 and 20.` — also before any request — and clamps an integer into the 1–20 window the Brave Web Search API documents (`0` → `1`, `50` → `20`). A valid request is unchanged: `q` still carries the query and `count` still carries the requested size, the API key check, the endpoint, the request headers and the result mapping are untouched, and no dependency was added. `tests/import-web.test.ts` adds cases for a blank query and a non-integer count with `fetch` never called, the trimmed query and default count on the wire, the clamp table, and the omitted-count default.

- Bump package version to `1.5.22` for the single-owner imported content budget.

- Give the imported content budget one owner so the truncation marker is not a heuristic: `htmlToText` in `src/url-content.ts` truncated its own output at `MAX_CONTENT_CHARS` and `fetchUrlContent` truncated the result a second time, which forced `truncateWithMarker` in `src/text-truncate.ts` to treat any text ending with the literal `\n...[truncated]` as already final. A page whose own text ended that way (for example one quoting a previous truncation) bypassed the 12,000-character budget entirely and flowed into the playbook import uncut. `fetchUrlContent` — the boundary that produces `FetchedUrlContent` — now performs the single cut for both the HTML and plain-text paths, `htmlToText` only extracts text, and the `text.endsWith(TRUNCATION_MARKER)` early return is gone from `truncateWithMarker`, so a marker inside page text is content, not a skip signal. The code-point-safe surrogate back-off, the `\n...[truncated]` marker, the `MAX_CONTENT_CHARS` value (12,000, marker still outside the budget), the batch `fetchUrlContents` behaviour, the `url`/`title`/`fetchedAt` fields, and the confirmation-preview budget in `src/import-web-handlers.ts` (same primitive, still marked on a cut) are unchanged. `tests/url-content.test.ts` moves the emoji/code-point budget cases onto `fetchUrlContent`'s HTML path, pins exactly one marker on an over-budget HTML cut, and adds plain-text and HTML cases whose own text ends with `...[truncated]` to prove the budget still applies.

- Bump package version to `1.5.21` for HTML entity decoding in imported page text.

- Decode numeric and common named HTML entities in imported page text: `htmlToText` in `src/url-content.ts` decoded exactly six entities through a chain of `.replace` calls, so a documentation or blog page landed in the drafted playbook steps and the search context as `The team&#8217;s goal &mdash; ship faster&hellip;` instead of `The team’s goal — ship faster…`. The decoding step is now a single pass over decimal (`&#8217;`) and hex (`&#x2019;`) numeric references plus an explicit `NAMED_HTML_ENTITIES` table (`nbsp`, `mdash`, `ndash`, `hellip`, `rsquo`, `lsquo`, `ldquo`, `rdquo`, `copy`, `reg`, `trade`, and the `amp`/`lt`/`gt`/`quot` the chain already handled), so the next missing entity is a one-line addition rather than another `.replace`. Numeric references build their replacement with `String.fromCodePoint` behind a range guard: an out-of-range code point (`&#x110000;`), a surrogate (`&#xD800;`), `&#0;` and any name outside the table (`&bogus;`) stay as written instead of throwing or leaving a lone surrogate behind, and an astral reference (`&#x1F680;`) arrives as one intact well-formed code point. Decoding once also keeps `&amp;mdash;` as the literal text `&mdash;` rather than resolving it a second time. Script/style removal, block-level newline substitution, tag stripping, whitespace normalization and the trailing `truncateWithMarker` are unchanged, and no dependency was added. `tests/url-content.test.ts` adds six cases alongside the existing ones.

- Bump package version to `1.5.20` for the atomic run-state JSON write.

- Write run-state JSON atomically so an interrupted save cannot strand a run: `writeJsonFile` in `src/json-files.ts` — the single writer for `.pi/playbook-runs/<run-id>.json` and `active.json` — now serializes the same bytes to a unique temporary sibling file in the same directory and `rename`s it over the target, removing the temporary file if the write or rename fails. A process killed mid-write, a full disk, or two Pi processes saving at once can no longer leave a truncated state file that `readJsonResult` reports as "invalid JSON ... repair or delete it"; concurrent readers see either the previous file or the new one. Successful output bytes are unchanged (`JSON.stringify(value, null, 2)` plus `\n`, `mkdir` with `recursive: true`), the temporary sibling name is independent of the target file name so a long run id that saved before still saves (a name derived from the target would exceed the 255-byte per-component limit), and the reader-side corrupt-state warnings are untouched. New `tests/json-files.test.ts` covers format parity, full replacement of stale content, missing-directory creation, a target name too long to carry a name-derived temporary sibling, and deterministic failure paths (rename onto a directory, parent path that is a file) with no temporary file left behind.

- Bump package version to `1.5.19` for the surrogate-safe import-web draft prompt preview.

- Stop the `/playbook:import-web` draft prompt preview from splitting an emoji: the confirmation body the user reads before page text is sent to the model cut the prompt with `String#slice`, which counts UTF-16 units, so a cut landing between a high and a low surrogate left half an emoji in the dialog. The code-point-safe rule now lives in one place — `truncateWithMarker` and `TRUNCATION_MARKER` in the new `src/text-truncate.ts` — and both truncations share it: `src/url-content.ts` keeps its DOT-4670 behavior unchanged (surrogate back-off, already-marked text is final, the `\n...[truncated]` marker still outside the 12,000-character content budget), and `src/import-web-handlers.ts` drops its local `truncateForUi` in favor of the shared helper against the now-exported `PROMPT_PREVIEW_MAX_CHARS` (1,800) preview budget. `tests/import-web.test.ts` records the `ui.confirm` body through `handleImportWebCommand` and asserts the preview is `String#isWellFormed()`, ends with `...[truncated]`, drops the split emoji, and returns a prompt ending at or under the budget unchanged.

- Bump package version to `1.5.18` for the surrogate-safe import-web truncation.

- Keep import-web content truncation from splitting an emoji: `truncateText` in `src/url-content.ts` now backs the cut off by one UTF-16 unit when unit `MAX_CONTENT_CHARS` (12,000) would land between a surrogate pair, so `FetchedUrlContent.text` — and with it the drafted `playbooks/*.yml` and the model prompt — no longer ends with a lone high surrogate that surfaces as a replacement character. The `\n...[truncated]` marker is unchanged and still sits outside the 12,000-character content budget, ASCII truncation keeps its exact current length, a pair that ends exactly at the budget is kept whole instead of being trimmed, and content that ends at the budget is still returned without a marker. `truncateText` also returns already-marked text as-is, because `htmlToText` truncates its own result and `fetchUrlContent` truncates it a second time: re-slicing a marked body kept the marker's leading newline and appended a second marker. `tests/url-content.test.ts` adds those five cases and asserts `String#isWellFormed()` on the truncated output.

- Bump package version to `1.5.17` for the shipped README command-table correction.

- Add `tests/readme-commands.test.ts`, a README ↔ registered-command drift guard that derives both sides from the repo at test time (`extensions/index.ts` `COMMANDS` / `RECORD_COMMANDS` tables plus the explicit `registerCommand` calls, and the README `## Usage summary` table with argument suffixes stripped) and fails when a registered `playbook:*` command is undocumented or a documented row is no longer registered. The guard proved `/playbook:record` was missing from the table, so the README now documents it as the alias entry point for `/playbook:record:*`; `ROADMAP.md` records the closed checklist row. Docs and tests only, no production behavior change. Released with the `1.5.17` patch bump below because the README ships in the npm package.

- Refresh the shipped README: add the required Trusted Publishing badge (linked to the README Release section), disclose that Pi packages execute code with local permissions, scope the Security egress bullet so it matches `/playbook:import-web` (Brave Search query, result-URL fetches, and page text sent to the current Pi model) instead of claiming no data leaves the machine, and restate the Development toolchain floors as TypeScript 7.0+ / tsx 4.23+ to match the pinned devDependencies.

- Bump package version to `1.5.16` for the shipped-README correction.

- Pin the Pi SDK development/test packages to 1.7.0 and re-verify this extension's real-host import-web, handled-error, reload, and native-shell behavior against the actual Pi host. 1.7.0 removes install telemetry from the host and reshapes `pi-ai` provider response hooks and `pi-tui` key hints; this package calls none of those APIs, so no code change is needed. `docs/pi-sdk-compatibility.md` and the curated `docs/verification/pi-sdk-smoke.json` now record the 1.7.0 observations instead of the stale 1.5.x ones. Not released on its own; ships with the next version bump.

- `htmlToText` now turns real `<br>` tags (`<br>`, `<br/>`, `<br />`, and `<br>` with attributes) into line breaks instead of spaces, and adds `tests/url-content.test.ts` covering `htmlToText`, `fetchUrlContent`, and `fetchUrlContents`. Not released on its own; ships with the next version bump.

- Tighten playbook validation so a malformed definition can no longer pass: `doneWhen: []` is now rejected as "must be a non-empty string array", and `entry`, `primarySkill`, transition `to`, and active-run `currentStep` lookups only accept keys actually declared in the playbook instead of any inherited object property such as `toString` or `valueOf`. Run-state validation also no longer throws when a playbook has no `steps` map. Two related fixes: a non-object `skills` value no longer iterates string characters into bogus `skills.0` errors, and a non-object `steps` value no longer crashes run validation.

- Add `tests/validation-corpus.test.ts`: a table-driven corpus that starts from one valid playbook, applies a single mutation per case, and pins the exact rejection message (path prefix included) for 32 validation paths plus the duplicate-id and run-state rejections.

- Bump package version to `1.5.15` for the validation strictness fixes.

- Tolerate a corrupt run-state file: a damaged `.pi/playbook-runs/<id>.json` (truncated JSON, hand-edited JSON, or the wrong shape such as a non-string `updatedAt` or a non-array `history`) no longer breaks `/playbook:history`, `/playbook:rundiff`, the run-selection UI, or the `session_start` hook. Healthy runs are still listed, each damaged file is reported once by path with an actionable message, and no state file is deleted or rewritten automatically. Direct single-run loads (`/playbook:status`, `/playbook:done`) now fail with the same path-named message instead of a bare `SyntaxError`.

- Bump package version to `1.5.14` for the corrupt run-state tolerance.

- Pin the Pi SDK development/test packages to 1.5.0 and verify the extension's real-host import-web, handled-error, reload, and native-shell behavior against the actual Pi host.

- Bump package version to `1.5.13` for Pi SDK 1.5.0 compatibility.

- Centralize active run and recording-session pointer persistence in `src/active-state.ts`, preserving their distinct ID validation.

- Bump package version to `1.5.12` for the active-pointer refactor.

- Centralize pretty-printed JSON state writes for playbook runs and recording sessions in `src/json-files.ts`.

- Pin the Pi SDK development/test packages to 1.2.0 and verify this extension's import, handled-error, reload, and native-shell behavior against the actual Pi host; its `before_agent_start` handler only reads `systemPrompt`, so the v1.2.0 user/custom message union requires no migration here.

- Bump package version to `1.5.10` for the Pi SDK compatibility update.

- Bump package version to `1.5.11` for the shared JSON state writer refactor.

- Move the shared `FetchLike` contract into `src/fetch-with-timeout.ts`, keeping search and URL fetching independent of each other's types.

- Use the provider-authenticated `modelRegistry.streamSimple()` API for import-web drafts and verify actual extension behavior in CI.

- Batch completed-history and recent run-diff playbook lookups to avoid repeated loading.

- Centralize optional JSON state-file loading in `src/fs-errors.ts` so run and record state modules share identical missing-file and parse-error behavior.

- Consolidate duplicated ENOENT detection into `src/fs-errors.ts` for run state, record state, playbook loading, and gitignore advisory paths.

- Include `CHANGELOG.md` and `SECURITY.md` in the npm package `files` manifest so `npm pack` ships both alongside README and LICENSE.

- Bump package version to `1.5.3` for the next patch release.

- Add Buy Me a Coffee sponsor button to README and native GitHub funding link via `.github/FUNDING.yml`.

## [1.5.26] - 2026-12-29

### Changed

- Dependabot: chore(deps-dev): bump the npm-dependencies group across 1 directory with 3 updates (#81).

## [1.5.25] - 2026-12-22

### Changed

- Dependabot: chore(deps-dev): bump the pi-sdk group with 4 updates (#79).

## 1.5.2

- Runtime gitignore advisory now covers `.pi/playbook-records/` in addition to `.pi/playbook-runs/`; `docs/examples.md` aligned with README.

## 1.5.0

- Implemented `/playbook:import-web` to import external workflow articles into validated playbook drafts.
- Added Brave Search adapter support (`BRAVE_SEARCH_API_KEY` or `BRAVE_API_KEY`), URL fetching, model-assisted drafting with confirmation, skill mapping, and Required Source Trace metadata in saved YAML.
- Documented Brave Search and model configuration requirements in README.

## 1.4.0

- Dogfood review of `/playbook:rundiff`: step change lines include step names, duplicate final-outcome lines are omitted, and run-pair selectors show outcomes.
- Documented when to prefer rundiff vs history after regression dogfood.

- Added `/playbook:rundiff` to compare recent completed playbook runs with a compact diff view.
- The diff highlights meaningful changes: different playbooks, step sequences, outcomes, and extra/missing steps.
- Handles edge cases: identical runs (shows "All steps match"), changed runs (per-step diff), and insufficient runs (guidance to complete more runs).
- Documented rundiff usage, a regression/debugging example, and `rundiff vs history` comparison in `docs/examples.md`.

## 1.3.0

- Added `/playbook:history` to browse completed runs with compact metadata (playbook name, run id, finished time, final outcome).
- `/playbook:status` now points to history when no active run is loaded.
- Documented active vs completed run lifecycle in README, `docs/examples.md`, and `CONTEXT.md`.

## 1.2.0

- Implemented `/playbook:record:*` commands for explicit skill-flow recording with start, mark, branch, stop, and status subcommands.
- Added Recorded Skill Flow → Playbook Draft conversion with preview, strict validation, and confirm-before-save to `.pi/playbooks/`.
- Added `src/draft-save.ts` as the shared validation gate for recorded (and future imported) drafts.
- Documented how record complements deferred `/playbook:import-web` in README.

## 1.1.0

- Added Pi OSS lane sample playbooks: `pi-oss-new.yml`, `pi-oss-bootstrap-only.yml`, and `oss-maintenance-onboard.yml`.
- Documented when to use generic vs Pi OSS samples in README and expanded `docs/examples.md` with copy-and-start steps.
- Added `tests/samples.test.ts` to validate packaged samples against the strict schema and vault skill names.

## 1.0.1

- Added root `SECURITY.md` with vulnerability reporting instructions.
- Linked README Security section to `SECURITY.md`.

## 1.0.0

### Breaking changes

- Removed legacy `/playbook <subcommand>` space-dispatch. Use colon commands only (`/playbook:list`, `/playbook:start`, etc.).
- Removed explicit-argument forms (`/playbook:start <id>`, `/playbook:resume <run-id>`, `/playbook:choose <outcome>`, `/playbook:cancel <run-id>`). All subcommands are argument-free and use the Pi TUI selection UI on the happy path.
- Removed tab-completion for playbook IDs, run IDs, outcomes, and `--run` flags.

### Changed

- `playbook:*` commands are now the sole registered command surface.
- Auto-advance suggestion messages point to `/playbook:choose` without embedding outcome names.

## 0.1.5

- Rewrote README to align with the Pi OSS minimal-docs policy.
  - Added badges (CI, Publish, npm version, npm downloads, License, Pi package).
  - Added durable sections: What this is, Features, Install, Quick start, Usage summary, Package contents, Development, Release, Security, Links, License.
  - Documented all seven commands with a summary table.
  - Added Playbook YAML structure reference with auto advance modes.
  - No changes to runtime code.

## 0.1.4

- Initial public release.

## [1.5.7] - 2026-09-30

### Changed

- Update `@earendil-works/pi-*` dependencies to `0.99.1`.

## [1.5.4] - 2026-08-04

### Changed

- Bump package version for the Discord release webhook verification.

