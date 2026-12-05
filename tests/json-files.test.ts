import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { writeJsonFile } from "../src/json-files.js";

test("writeJsonFile keeps the exact JSON format and leaves no temporary file", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-json-files-format-"));
  const path = join(cwd, "run.json");
  const value = { runId: "run-1", history: [{ step: "entry" }], nested: { flag: true, count: 2 } };
  try {
    await writeJsonFile(path, value);
    assert.equal(await readFile(path, "utf8"), `${JSON.stringify(value, null, 2)}\n`);
    assert.deepEqual(await readdir(cwd), ["run.json"]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("writeJsonFile fully replaces older, longer content", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-json-files-replace-"));
  const path = join(cwd, "run.json");
  try {
    await writeFile(path, `${JSON.stringify({ stale: "x".repeat(500) }, null, 2)}\n`, "utf8");
    await writeJsonFile(path, { runId: "run-2" });
    assert.equal(await readFile(path, "utf8"), '{\n  "runId": "run-2"\n}\n');
    assert.deepEqual(await readdir(cwd), ["run.json"]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("writeJsonFile creates missing parent directories", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-json-files-mkdir-"));
  const path = join(cwd, ".pi", "playbook-runs", "run-1.json");
  try {
    await writeJsonFile(path, { runId: "run-1" });
    assert.equal(await readFile(path, "utf8"), '{\n  "runId": "run-1"\n}\n');
    assert.deepEqual(await readdir(join(cwd, ".pi", "playbook-runs")), ["run-1.json"]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("writeJsonFile saves a target whose name cannot carry a name-derived temporary sibling", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-json-files-long-name-"));
  // 240 ASCII bytes is a valid target component (the per-component limit is
  // 255), but a `.${target}.${uuid}.tmp` sibling would be 282 bytes and fail on
  // every platform. Run ids and their file names are free text with no length
  // limit, so this pins that the temporary sibling never grows with the target.
  const name = `${"r".repeat(235)}.json`;
  const path = join(cwd, name);
  try {
    await writeJsonFile(path, { runId: "run-1" });
    assert.equal(await readFile(path, "utf8"), '{\n  "runId": "run-1"\n}\n');
    assert.deepEqual(await readdir(cwd), [name]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("writeJsonFile removes the temporary file when the rename fails and keeps the target", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-json-files-rename-fail-"));
  // A non-empty directory at the target path makes rename fail on every platform.
  const path = join(cwd, "run.json");
  await mkdir(path);
  await writeFile(join(path, "keep.txt"), "previous content", "utf8");
  try {
    await assert.rejects(() => writeJsonFile(path, { runId: "run-1" }));
    assert.equal(await readFile(join(path, "keep.txt"), "utf8"), "previous content");
    assert.deepEqual(await readdir(cwd), ["run.json"]);
    assert.deepEqual(await readdir(path), ["keep.txt"]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("writeJsonFile fails without a temporary file when the parent path is a file", async () => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-playbook-json-files-parent-file-"));
  const blocker = join(cwd, "blocker");
  await writeFile(blocker, "not a directory", "utf8");
  try {
    await assert.rejects(() => writeJsonFile(join(blocker, "run.json"), { runId: "run-1" }));
    assert.equal(await readFile(blocker, "utf8"), "not a directory");
    assert.deepEqual(await readdir(cwd), ["blocker"]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
