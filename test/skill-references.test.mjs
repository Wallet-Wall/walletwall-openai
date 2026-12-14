import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createHandler } from "../dist/handler.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const upstream = join(root, ".upstream", "source", "plugin", "skills", "vault-readiness");
// The packager's two lists, read from the packager itself.
const lists = spawnSync("python3", ["-B", "-c",
  "import json, sys; sys.path.insert(0, sys.argv[1]); import package; " +
  "print(json.dumps({'fixtures': package.FIXTURES, 'references': package.SKILL_REFERENCES}))",
  join(root, "scripts")], { encoding: "utf8" });
assert.equal(lists.status, 0, lists.stderr);
const { fixtures, references } = JSON.parse(lists.stdout);

const handle = createHandler();
let id = 0;
async function rpc(method, params) {
  const response = await handle(new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
  }));
  const body = await response.json();
  assert.ok(response.ok && body.result, `${method} failed`);
  return body.result;
}

test("the package ships exactly the reference files of the pinned upstream skill, which names each of them", async () => {
  const shipped = (await readdir(join(upstream, "references"))).sort();
  assert.deepEqual([...references].sort(), shipped);
  const text = await readFile(join(upstream, "SKILL.md"), "utf8");
  for (const name of shipped) assert.ok(text.includes(`references/${name}`), name);
});

test("each upstream skill reference is, byte for byte, the pinned upstream file and the resource the built engine serves", async () => {
  const extension = { "application/json": ".json", "application/schema+json": ".json", "text/markdown": ".md" };
  const { resources } = await rpc("resources/list", {});
  for (const name of references) {
    const resource = resources.find(({ uri, mimeType }) =>
      uri.slice("walletwall://".length).replaceAll("/", "-") + extension[mimeType] === name);
    assert.ok(resource, `${name} names no served resource`);
    const served = Buffer.from((await rpc("resources/read", { uri: resource.uri })).contents[0].text, "utf8");
    const packaged = await readFile(join(root, "dist", "skill-references", name));
    assert.ok(packaged.equals(served), `${name} differs from ${resource.uri}`);
    assert.ok(packaged.equals(await readFile(join(upstream, "references", name))), `${name} differs from the pinned file`);
  }
});

test("the claims schema ships once, as the exact served bytes: the re-serialized fixture copy is retired", () => {
  assert.ok(references.includes("schemas-claims.json"));
  assert.ok(!fixtures.includes("wwep-claims.json"));
  assert.deepEqual([...fixtures].sort(), [
    "conflict-CNF-002.json", "normalize-balance.json", "provenance-label.json",
    "readiness-established.json", "readiness-incomplete.json", "wwep-evidence.schema.json",
  ]);
});

test("review fixtures stay separate from upstream references, and the adapted skill names every upstream reference", async () => {
  assert.deepEqual(fixtures.filter((name) => references.includes(name)), []);
  const cases = JSON.parse(await readFile(join(root, "plugin", "review-cases.json"), "utf8"));
  for (const group of ["positive", "negative"]) {
    for (const reviewCase of cases[group]) for (const name of reviewCase.fixtures ?? []) assert.ok(fixtures.includes(name), name);
  }
  const adapted = await readFile(join(root, "plugin", "skills", "vault-readiness", "SKILL.md"), "utf8");
  for (const name of references) assert.ok(adapted.includes(`references/${name}`), name);
});
