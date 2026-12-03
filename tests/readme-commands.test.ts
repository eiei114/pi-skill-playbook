import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const repoRoot = join(import.meta.dirname, "..");
const extensionEntry = "extensions/index.ts";

function read(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), "utf8");
}

const extensionSource = read(extensionEntry);
const readme = read("README.md");

function mutate(source: string, pattern: RegExp, replacement: string): string {
  const mutated = source.replace(pattern, replacement);
  assert.notEqual(mutated, source, "fixture mutation must change the source");
  return mutated;
}

/** Module that declares a command table: `extensions/index.ts` itself, or the import that provides it. */
function tableModulePath(table: string, indexSource: string): string {
  if (new RegExp(`^(?:export )?const ${table} = \\[`, "m").test(indexSource)) {
    return extensionEntry;
  }
  for (const match of indexSource.matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)";/g)) {
    const bindings = match[1].split(",").map((binding) => binding.trim().replace(/^type\s+/, ""));
    if (bindings.includes(table)) {
      return join("extensions", match[2]).replace(/\.js$/, ".ts");
    }
  }
  assert.fail(`${extensionEntry} must declare or import the ${table} command table`);
}

/** Command names in a `["name", "description"]` table literal, read from the repo at test time. */
function commandTableNames(table: string, indexSource: string): string[] {
  const modulePath = tableModulePath(table, indexSource);
  const source = modulePath === extensionEntry ? indexSource : read(modulePath);
  const block = new RegExp(`^(?:export )?const ${table} = \\[([\\s\\S]*?)^\\]`, "m").exec(source);
  assert.ok(block, `${modulePath} must keep ${table} as a readable array literal`);
  const names = [...block[1].matchAll(/^\s*\[\s*"([^"]+)"/gm)].map((row) => row[1]);
  assert.ok(names.length > 0, `${table} in ${modulePath} must declare at least one command`);
  return names;
}

/**
 * Every `playbook:*` name `extensions/index.ts` registers: literal `registerCommand("…")` calls plus
 * each table-driven loop (`COMMANDS`, `RECORD_COMMANDS`). A registration form this guard cannot read
 * fails instead of being skipped, so no command can slip past undocumented.
 */
function registeredCommands(indexSource: string): string[] {
  const commands = new Set<string>();

  const literals = [...indexSource.matchAll(/pi\.registerCommand\(\s*(["'])([^"']+)\1/g)];
  for (const match of literals) {
    commands.add(match[2]);
  }

  const loops = [...indexSource.matchAll(/of\s+([A-Z][A-Za-z0-9_]*)\)\s*\{\s*pi\.registerCommand\(\s*`([^`]*)\$\{command\}`/g)];
  for (const match of loops) {
    const [, table, prefix] = match;
    for (const name of commandTableNames(table, indexSource)) {
      commands.add(`${prefix}${name}`);
    }
  }

  const callSites = [...indexSource.matchAll(/pi\.registerCommand\(/g)];
  assert.equal(
    literals.length + loops.length,
    callSites.length,
    `${extensionEntry} must register commands as literal names or table loops; an unresolvable registerCommand call would hide a command from this guard`,
  );
  assert.ok(commands.size > 0, `${extensionEntry} must register at least one command`);
  return [...commands].sort();
}

function extractUsageSummary(markdown: string): string {
  const start = markdown.indexOf("\n## Usage summary\n");
  assert.ok(start >= 0, "README must include a `## Usage summary` section");
  const afterHeading = markdown.indexOf("\n", start + 1) + 1;
  const body = markdown.slice(afterHeading);
  const nextHeading = body.search(/^#{2,3} /m);
  return nextHeading === -1 ? body : body.slice(0, nextHeading);
}

/**
 * Command tokens documented in the README `## Usage summary` table. Argument suffixes (`<id>`,
 * `--name`, `[<skill>]`, …) are ignored; `/skill:` examples elsewhere in the README are never read.
 */
function documentedCommands(markdown: string): string[] {
  const commands: string[] = [];
  for (const line of extractUsageSummary(markdown).split(/\r?\n/)) {
    if (!line.startsWith("|")) continue;
    const firstCell = line.split("|")[1] ?? "";
    if (/^\s*Command\s*$/.test(firstCell) || /^[\s:-]+$/.test(firstCell)) continue;
    const match = /^\s*`\/(playbook:[^\s`]+)([^`]*)`\s*$/.exec(firstCell);
    assert.ok(
      match && !match[2].includes("playbook:"),
      `Usage summary rows must document exactly one \`/playbook:<name>\` command, got: ${firstCell.trim()}`,
    );
    commands.push(match[1]);
  }
  assert.ok(commands.length > 0, "README `## Usage summary` must document at least one command");
  return commands;
}

function assertNoCommandDrift(markdown: string, indexSource: string = extensionSource): void {
  const registered = registeredCommands(indexSource);
  const documented = documentedCommands(markdown);

  assert.deepEqual(
    registered.filter((command) => !documented.includes(command)),
    [],
    "registered commands missing from the README `## Usage summary` table",
  );
  assert.deepEqual(
    documented.filter((command) => !registered.includes(command)),
    [],
    "README `## Usage summary` rows that extensions/index.ts no longer registers",
  );
}

test("README usage summary matches the commands extensions/index.ts registers", () => {
  assertNoCommandDrift(readme);
});

test("command extraction reads the registered tables instead of a committed list", () => {
  const registered = registeredCommands(extensionSource);
  assert.ok(registered.includes("playbook:rundiff"), "COMMANDS entries must be extracted");
  assert.ok(registered.includes("playbook:record:branch"), "RECORD_COMMANDS entries must be extracted");
  assert.ok(registered.includes("playbook:import-web"), "literal registerCommand calls must be extracted");

  const withExtraCommand = mutate(
    extensionSource,
    /^(\s*)\["rundiff", "[^"]*"\],$/m,
    `$1["rundiff", "compare recent completed playbook runs"],\n$1["teleport", "beam a run away"],`,
  );
  assert.ok(registeredCommands(withExtraCommand).includes("playbook:teleport"));

  const withExtraRegistration = mutate(
    extensionSource,
    /^(\s*)pi\.registerCommand\("playbook:record", \{$/m,
    `$1pi.registerCommand("playbook:rewind", { description: "rewind", handler: async () => {} });\n$1pi.registerCommand("playbook:record", {`,
  );
  assert.ok(registeredCommands(withExtraRegistration).includes("playbook:rewind"));

  const withSingleQuotedName = mutate(
    extensionSource,
    /pi\.registerCommand\("playbook:import-web"/,
    "pi.registerCommand('playbook:import-web'",
  );
  assert.ok(registeredCommands(withSingleQuotedName).includes("playbook:import-web"));

  const withComputedName = mutate(
    extensionSource,
    /pi\.registerCommand\("playbook:record"/,
    "pi.registerCommand(RECORD_COMMAND_NAME",
  );
  assert.throws(() => registeredCommands(withComputedName), /unresolvable registerCommand call/);
});

test("undocumented registered command fails the guard", () => {
  const withoutRundiff = mutate(readme, /^\| `\/playbook:rundiff`[^\n]*\n/m, "");
  assert.throws(() => assertNoCommandDrift(withoutRundiff), /playbook:rundiff/);

  const withNewCommand = mutate(
    extensionSource,
    /^(\s*)\["history", "[^"]*"\],$/m,
    `$1["history", "browse completed playbook runs"],\n$1["teleport", "beam a run away"],`,
  );
  assert.throws(() => assertNoCommandDrift(readme, withNewCommand), /playbook:teleport/);
});

test("README row without a registration fails the guard", () => {
  const withGhostRow = mutate(
    readme,
    /^\| `\/playbook:list` \|/m,
    "| `/playbook:teleport <where>` | Beam a run somewhere else |\n| `/playbook:list` |",
  );
  assert.throws(() => assertNoCommandDrift(withGhostRow), /playbook:teleport/);
});

test("usage summary row without a single playbook command fails the guard", () => {
  const withoutCommandToken = mutate(readme, /^\| `\/playbook:list` \|/m, "| list playbooks |");
  assert.throws(() => assertNoCommandDrift(withoutCommandToken), /must document exactly one/);

  const withSecondCommandInRow = mutate(
    readme,
    /^\| `\/playbook:list` \|/m,
    "| `/playbook:list /playbook:teleport` |",
  );
  assert.throws(() => assertNoCommandDrift(withSecondCommandInRow), /must document exactly one/);
});
