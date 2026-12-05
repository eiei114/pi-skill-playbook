import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export async function writeJsonFile(path: string, value: object): Promise<void> {
  const directory = dirname(path);
  await mkdir(directory, { recursive: true });
  // Keep the temporary sibling independent of the target name: run ids are free
  // text, and a name built from a long target would exceed the 255-byte
  // per-component limit and turn a save that used to work into ENOENT.
  const tempPath = join(directory, `.pi-json-${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}
