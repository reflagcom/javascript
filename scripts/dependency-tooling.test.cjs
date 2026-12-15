const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");

async function temporaryDirectory(t) {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "dependency-tooling-"),
  );
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
}

test("TypeDoc finds nested files with positive and negated globs", async (t) => {
  const directory = await temporaryDirectory(t);
  const included = ["root.ts", "src/nested/entry.ts"];
  for (const file of [
    ...included,
    "node_modules/ignored.ts",
    "src/node_modules/ignored.ts",
  ]) {
    const absolute = path.join(directory, file);
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, "");
  }
  const utility = path.join(
    path.dirname(require.resolve("typedoc")),
    "lib/utils/fs.js",
  );
  const { glob } = await import(pathToFileURL(utility).href);
  assert.deepEqual(
    glob("**/*.ts", directory).sort(),
    included.map((file) => path.join(directory, file)).sort(),
  );
  assert.deepEqual(
    glob("!**/node_modules/**", directory).sort(),
    included.map((file) => path.join(directory, file)).sort(),
  );
});
