const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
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

test("tar retains the streaming APIs used by Lerna and node-gyp", async (t) => {
  const source = await temporaryDirectory(t);
  const target = await temporaryDirectory(t);
  const { create } = createRequire(require.resolve("lerna"))("tar");
  const { extract } = createRequire(require.resolve("node-gyp"))("tar");

  await fs.writeFile(path.join(source, "fixture.h"), "#define FIXTURE 1\n");
  await fs.writeFile(path.join(source, "README.md"), "Compatibility fixture\n");
  await pipeline(
    create({ cwd: source, prefix: "package/", portable: true, gzip: true }, [
      "fixture.h",
      "README.md",
    ]),
    extract({ cwd: target, strip: 1, filter: (file) => file.endsWith(".h") }),
  );
  assert.deepEqual(await fs.readdir(target), ["fixture.h"]);
  assert.equal(
    await fs.readFile(path.join(target, "fixture.h"), "utf8"),
    "#define FIXTURE 1\n",
  );
});
