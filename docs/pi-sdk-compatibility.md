# Pi SDK 1.8.0 compatibility

This package is verified with `@earendil-works/pi-agent-core`, `pi-ai`,
`pi-coding-agent`, and `pi-tui` pinned to `1.8.0` for development and tests.
The published peer dependency on `pi-coding-agent` remains `*`; SDK pins are
not runtime dependency or peer-range changes, so this pin update carries no
package version bump (the same policy the merged `1.5.2` -> `1.6.0` and
`1.6.0` -> `1.7.0` pin updates followed). The shared migration findings and
runtime smoke contract were independently verified in the merged
[pi-extension-template baseline PR #141](https://github.com/eiei114/pi-extension-template/pull/141).

## 1.8.0 API compatibility findings

Pi 1.8.0 ships three host breaking changes, none of which reaches a code path
in this package. `getShellConfig()` now returns `commandTransport: "env"` for
Git Bash and other `bash.exe` on Windows (except WSL launchers), so the command
travels in the environment variable named by the new `SHELL_COMMAND_ENV_VAR`
export instead of being appended to `args`. This package never calls
`getShellConfig()` and spawns no child process: `getShellConfig`,
`commandTransport`, `SHELL_COMMAND_ENV_VAR` and `child_process` have no matches
under `src/` or `extensions/`. `SessionManager.open(path)` without `sessionDir`
now creates new sessions in the default directory of the session's cwd,
`usesDefaultSessionDir()` reports whether a custom session directory was given,
and `SessionManager.getCustomSessionDir()` is new. This package opens no session
and writes no session file — `SessionManager`, `sessionDir` and
`usesDefaultSessionDir` have no matches — and keeps its own run state under
`.pi/playbook-runs/` (`RUNS_DIR` in `src/state.ts`) through `src/json-files.ts`.
OpenRouter's chat-completions image API was renamed from `openrouter-images` to
`openrouter-chat-images`, with `openrouter-images` now meaning OpenRouter's
`POST /images` endpoint and 1.7.0 model-store entries migrated on load. This
package declares no provider, no `models.json` entry and no image API name, so
that rename is host-side only.

The 1.8.0 additions are likewise surfaces this extension does not touch:
`pi.appendUsage()` for recording model usage the session's messages do not
carry, the stateless MCP `2026-07-28` protocol revision, the published
`mcp.json` JSON schema, the new decision models behind `models.classify()` in
codemode and `ctx.modelRegistry.classify()` in extensions, and unloaded
llama.cpp models in `/model`. `appendUsage`, `classify` and `mcp` have no
matches in this package; the only registry call remains
`ctx.modelRegistry.streamSimple()` in `extensions/import-web-pi-bridge.ts`.

`pi-ai` 1.8.0 adds `sessionId` to `ClassifierOptions` and `ImagesOptions` and
narrows OpenRouter's empty-`stop` retry to
`native_finish_reason: "MALFORMED_RESPONSE"`. This package still imports only
the `AssistantMessageEvent` type from `pi-ai` and defines no provider options,
classifier or image request, so neither change is observable here; the resolved
`@google/genai` stays at `3.6.1`. `pi-agent-core` 1.8.0 has no changelog
entries. `pi-tui` 1.8.0 folds `shift+backspace` and `shift+delete` into the
`tui.editor.deleteCharBackward` / `tui.editor.deleteCharForward` keybinding
defaults, fixes `Input.setValue()` cursor and undo behaviour plus GNU screen
colour detection, and exports `decodePrintableKey()`; all of it is host
rendering and editing. This package does not import `pi-tui` and registers no
TUI component and no keybinding.

`pi-coding-agent` 1.8.0 still pins `typebox` to `1.3.27` and the lockfile still
resolves a single copy; keep that rather than introducing a second TypeBox
version. The 1.7.0 findings below remain applicable, as do the earlier
`modelRegistry.streamSimple()` and `before_agent_start` migrations.

## 1.7.0 API compatibility findings

Pi 1.7.0 removes install telemetry from the host: the `/api/report-install`
reporting path, the `enableInstallTelemetry` setting
(`SettingsManager.getEnableInstallTelemetry()` /
`setEnableInstallTelemetry()`), and the `PI_TELEMETRY` environment variable.
A repository-wide search for `InstallTelemetry`, `PI_TELEMETRY`, and
`getShowCacheMissNotices` returns no matches in this package, so no call site
needs to change. The 1.6.1 transcript-notice breaking change (per-notice
settings replacing `showCacheMissNotices`) is also unaffected: this extension
never reads host settings for notices.

The 1.6.0 breaking change where extension components' `render()` returns
`readonly string[]` does not apply either: this package registers no TUI
components, extends no `Container`, and hands its widget text to
`ctx.ui.setWidget()` as a plain string array.

`pi-ai` 1.7.0 keeps `onResponse` as an optional provider hook that now also
fires for HTTP error responses and for each retried attempt, and its
`@google/genai` typing surface changed. This package imports only the
`AssistantMessageEvent` type from `pi-ai` and passes the stream from
`modelRegistry.streamSimple()` straight to its own iterator; it defines no
provider options, no `onResponse`, and no `@google/genai` types, so neither
change is observable here. The resolved `@google/genai` stays at `3.6.1`.

`pi-tui` 1.7.0 keybinding and notification changes only affect host rendering
and key hints. This package does not import `pi-tui` at all; it reaches the
host through the `ExtensionAPI`/`ExtensionCommandContext` types and calls
`ui.notify(..., level)`, `ui.confirm()`, `ui.input()`, `ui.select()`, and
`ui.setWidget(...)`, all of which are unchanged.

`pi-coding-agent` still pins `typebox` to `1.3.27`; keep the lockfile's
resolved version rather than introducing a second newer TypeBox copy.

The earlier `modelRegistry.streamSimple()` migration remains applicable: the
import-web draft path uses the active registry instead of the old global
`streamSimple` compatibility export, so authentication and headers come from
the host. The Pi 1.2.0 `before_agent_start` change also remains applicable:
`messageType` is a union, and only `user` events have `prompt`/`images`; custom
events have `message` and no `prompt`. This handler reads only the shared
`systemPrompt`. It does not access `ctx.isIdle()` or call `sendUserMessage()`
during startup, when the session is busy and a send requires `deliverAs`.

## 1.5.0 API compatibility findings

Pi 1.5.0 moves tool-argument validation to `@earendil-works/pi-schema`.
TypeBox schemas remain JSON Schema, but non-JSON-Schema features such as
`Type.Refine()`, `Type.BigInt()`, `Type.Undefined()`, `Type.Void()`, codecs,
and `Format.Set()` no longer validate tool arguments; constraints using those
features belong in `execute()`. Validation also coerces loosely typed values
before checking them and reports pi-schema validation messages. This package
does not register tools or define tool-argument schemas, so no migration is
needed.

The published `pi-ai` no longer re-exports TypeBox, and its `StringEnum` type
is a pi-schema `Schema<T>`, not a TypeBox schema. This package imports only
`AssistantMessageEvent` from `pi-ai` and does not use `StringEnum` or TypeBox
through that package, so those typing changes do not require code changes.
The 1.5.0 baseline documentation and release notes were reviewed for deprecated
APIs; no additional deprecated SDK call sites exist in this extension.

## Functional verification boundary

`npm run smoke:pi` and `npm run ci` run the CLI installed from the pinned local
Pi SDK, not a global Pi installation. The smoke starts actual Pi RPC processes
with an isolated temporary project and Pi agent directory and checks five
cases: extension registration, import-web draft creation, a handled empty-input
error, a second-process history response and clean shutdown, and the native
host-shell version. The happy path uses Pi's actual `modelRegistry.streamSimple()`
with the SDK's deterministic in-memory faux provider; no remote or paid
inference occurs. The actual Pi host, extension loader/lifecycle, RPC dispatch,
and feature handlers are not mocked. Only the project, source HTTP response,
skill, and provider response fixtures are isolated test data. The host-shell
check invokes the locally pinned CLI through the platform's native shell —
PowerShell on Windows, `/bin/sh` elsewhere — and the curated report records the
platform it actually ran on.

The curated observations are stored in
`docs/verification/pi-sdk-smoke.json`, produced by
`npm run smoke:pi -- --update-curated-report` from the run recorded in the
source issue, not by hand. CI executes the behavioral smoke itself; it does not
merely validate the report JSON.
