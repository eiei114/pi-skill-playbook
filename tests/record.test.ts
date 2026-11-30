import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "yaml";
import { definitionToYaml, validateDraftDefinition, savePlaybookDraft } from "../src/draft-save.js";
import {
  createRecordSession,
  markSkill,
  recordBranch,
  recordSessionToDefinition,
  renderRecordStatus,
} from "../src/record.js";
import {
  activeRecordFile,
  clearActiveRecordSession,
  loadActiveRecordSession,
  loadActiveRecordSessionId,
  saveRecordSession,
  sessionFile,
  setActiveRecordSession,
} from "../src/record-state.js";
import { handleRecordCommand } from "../src/record-handlers.js";
import type { PlaybookDefinition } from "../src/types.js";

const skills = new Set(["grill-with-docs", "to-prd", "to-issues"]);

test("record state transitions build a linear draft", () => {
  let session = createRecordSession("my-flow", "My Flow", "2026-06-01T00:00:00.000Z");
  session = markSkill(session, "grill-with-docs");
  session = recordBranch(session, "ready-for-prd");
  session = markSkill(session, "to-prd");
  session = recordBranch(session, "ready-for-issues");
  session = markSkill(session, "to-issues");

  const definition = recordSessionToDefinition(session);
  assert.equal(definition.id, "my-flow");
  assert.equal(definition.entry, "grill-with-docs");
  assert.equal(definition.steps["grill-with-docs"].transitions[0].outcome, "ready-for-prd");
  assert.equal(definition.steps["grill-with-docs"].transitions[0].to, "to-prd");
  assert.equal(definition.steps["to-issues"].transitions[0].to, "complete");
});

test("branch requires user-supplied outcome labels", () => {
  const session = markSkill(createRecordSession("branchy", "Branchy"), "grill-with-docs");
  assert.throws(() => recordBranch(session, "   "), /Branch outcome label is required/);
});

test("mark after an open step requires an explicit branch", () => {
  const session = markSkill(createRecordSession("blocked", "Blocked"), "grill-with-docs");
  assert.throws(() => markSkill(session, "to-prd"), /Run \/playbook:record:branch/);
});

test("recorded draft validation blocks missing skills", () => {
  const session = markSkill(createRecordSession("missing-skill", "Missing Skill"), "unknown-skill");
  const definition = recordSessionToDefinition(session);
  const { result } = validateDraftDefinition(definition, ".pi/playbooks/missing-skill.yml", skills);
  assert.equal(result.valid, false);
  assert.match(result.errors.join("\n"), /not an available Agent Skill/);
});

test("recorded draft validation passes with discovered skills", () => {
  let session = createRecordSession("valid", "Valid");
  session = markSkill(session, "grill-with-docs");
  session = recordBranch(session, "next");
  session = markSkill(session, "to-prd");
  const definition = recordSessionToDefinition(session);
  const { result } = validateDraftDefinition(definition, ".pi/playbooks/valid.yml", skills);
  assert.equal(result.valid, true);
});

test("renderRecordStatus shows pending branch state", () => {
  let session = markSkill(createRecordSession("status", "Status"), "grill-with-docs");
  session = recordBranch(session, "ready-for-prd");
  const lines = renderRecordStatus(session);
  assert.match(lines.join("\n"), /Pending branch: ready-for-prd/);
});

test("record session persistence round-trips", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-record-state-"));
  try {
    await clearActiveRecordSession(cwd);
    assert.equal(await loadActiveRecordSession(cwd), undefined);

    const session = markSkill(createRecordSession("persisted", "Persisted"), "grill-with-docs");
    await saveRecordSession(cwd, session);
    await setActiveRecordSession(cwd, session.sessionId);
    assert.equal(await readFile(sessionFile(cwd, session.sessionId), "utf8"), `${JSON.stringify(session, null, 2)}\n`);
    assert.equal(
      await readFile(activeRecordFile(cwd), "utf8"),
      `${JSON.stringify({ sessionId: session.sessionId }, null, 2)}\n`,
    );
    const loaded = await loadActiveRecordSession(cwd);
    assert.equal(loaded?.playbookId, "persisted");
    assert.equal(loaded?.currentStepId, "grill-with-docs");
    await clearActiveRecordSession(cwd);
    assert.equal(await loadActiveRecordSession(cwd), undefined);
    await clearActiveRecordSession(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("handleRecordCommand stop saves a validated draft after confirm", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-record-stop-"));
  try {
    const ui = new MockUi();
    const pi = {
      getCommands: () => [
        { source: "skill", name: "skill:grill-with-docs" },
        { source: "skill", name: "skill:to-prd" },
      ],
    };

    await handleRecordCommand(pi as any, "record:start", "recorded-flow --name Recorded Flow", { cwd, hasUI: true, ui });
    await handleRecordCommand(pi as any, "record:mark", "grill-with-docs", { cwd, hasUI: true, ui });
    await handleRecordCommand(pi as any, "record:branch", "ready-for-prd", { cwd, hasUI: true, ui });
    await handleRecordCommand(pi as any, "record:mark", "to-prd", { cwd, hasUI: true, ui });
    await handleRecordCommand(pi as any, "record:stop", "", { cwd, hasUI: true, ui });

    const saved = await readFile(join(cwd, ".pi/playbooks/recorded-flow.yml"), "utf8");
    assert.match(saved, /id: recorded-flow/);
    assert.match(saved, /primarySkill: grill-with-docs/);
    assert.equal(await loadActiveRecordSession(cwd), undefined);
    assert.equal(ui.confirms.length, 1);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("handleRecordCommand stop keeps a declined recording available for retry", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-record-decline-"));
  try {
    const ui = new MockUi(false);
    const pi = {
      getCommands: () => [{ source: "skill", name: "skill:grill-with-docs" }],
    };
    const ctx = { cwd, hasUI: true, ui };
    const draftPath = join(cwd, ".pi/playbooks/declined-flow.yml");

    await handleRecordCommand(pi as any, "record:start", "declined-flow", ctx);
    await handleRecordCommand(pi as any, "record:mark", "grill-with-docs", ctx);
    const original = await loadActiveRecordSession(cwd);
    assert.ok(original);

    await handleRecordCommand(pi as any, "record:stop", "", ctx);

    assert.equal(ui.confirms.length, 1);
    await assert.rejects(readFile(draftPath, "utf8"), { code: "ENOENT" });
    assert.equal(await loadActiveRecordSessionId(cwd), original.sessionId);
    assert.deepEqual(await loadActiveRecordSession(cwd), original);

    const retryUi = new MockUi();
    await handleRecordCommand(pi as any, "record:stop", "", { ...ctx, ui: retryUi });

    assert.equal(retryUi.confirms.length, 1);
    assert.deepEqual(parse(await readFile(draftPath, "utf8")), recordSessionToDefinition(original));
    assert.equal(await loadActiveRecordSessionId(cwd), undefined);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("savePlaybookDraft blocks save when validation fails", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-draft-save-"));
  try {
    await mkdir(join(cwd, ".pi/playbooks"), { recursive: true });
    const ui = new MockUi();
    const definition: PlaybookDefinition = {
      version: 1,
      id: "broken",
      name: "Broken",
      entry: "missing",
      skills: { "missing-skill": { role: "entry" } },
      steps: {
        missing: {
          primarySkill: "missing-skill",
          commandHint: "/skill:missing-skill",
          doneWhen: ["x"],
          transitions: [],
        },
      },
    };

    const saved = await savePlaybookDraft(cwd, definition, skills, ui, { sourceLabel: "Recorded" });
    assert.equal(saved, false);
    assert.equal(ui.notifications.some((entry) => entry.level === "error"), true);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("savePlaybookDraft refuses to overwrite an existing playbook", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-draft-collision-"));
  try {
    const playbookDir = join(cwd, ".pi/playbooks");
    const targetPath = join(playbookDir, "existing-flow.yml");
    await mkdir(playbookDir, { recursive: true });
    const original = "# hand-written playbook\nversion: 1\nid: existing-flow\nname: Hand Written\nentry: hand\n";
    await writeFile(targetPath, original, "utf8");

    const definition: PlaybookDefinition = {
      version: 1,
      id: "existing-flow",
      name: "Existing Flow",
      entry: "grill",
      skills: { "grill-with-docs": { role: "entry" } },
      steps: {
        grill: {
          primarySkill: "grill-with-docs",
          commandHint: "/skill:grill-with-docs",
          doneWhen: ["Problem is clear."],
          transitions: [{ outcome: "complete", to: "complete" }],
        },
      },
    };

    // The draft differs from the stored bytes, so an overwrite would be observable.
    assert.notEqual(definitionToYaml(definition), original);

    const ui = new MockUi();
    const saved = await savePlaybookDraft(cwd, definition, skills, ui, { sourceLabel: "Recorded" });

    assert.equal(saved, false);
    assert.equal(ui.confirms.length, 1);
    assert.equal(ui.notifications.some((entry) => /draft save skipped/i.test(entry.message)), false);

    const errorNotifications = ui.notifications.filter((entry) => entry.level === "error");
    assert.deepEqual(errorNotifications.map((entry) => entry.message), [
      `Recorded draft already exists at ${targetPath}.`,
    ]);
    assert.equal(ui.notifications.some((entry) => /^Saved playbook draft to /.test(entry.message)), false);
    assert.equal(await readFile(targetPath, "utf8"), original);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

class MockUi {
  notifications: Array<{ message: string; level: "info" | "warning" | "error" }> = [];
  confirms: Array<{ title: string; message: string }> = [];

  constructor(private readonly confirmResult = true) {}

  notify(message: string, level: "info" | "warning" | "error") {
    this.notifications.push({ message, level });
  }

  async confirm(title: string, message: string) {
    this.confirms.push({ title, message });
    return this.confirmResult;
  }
}
