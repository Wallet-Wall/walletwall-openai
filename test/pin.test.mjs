import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { pinnedObjectMatches, sha512 } from "../scripts/pinned-object.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const pin = JSON.parse(await readFile(join(root, "upstream.json"), "utf8"));
const skill = "plugin/skills/vault-readiness/SKILL.md";
// The upstream skill as `npm run pin` extracted it from the pinned commit.
const pinnedBytes = await readFile(join(root, ".upstream", "source", skill));
const skillPin = { blob: pin.skillBlob, sha512: pin.skillSha512 };
// A Git object store as scripts/pin.mjs reads it: the object id the pinned tree records for a path, and its bytes.
const store = (id, bytes) => ({
  blob: (path) => (path === skill ? id : null),
  read: (path) => (path === skill ? bytes : Buffer.alloc(0)),
});

test("upstream.json pins the upstream skill by Git object id and by the SHA-512 of its bytes", () => {
  assert.match(pin.skillBlob, /^[0-9a-f]{40}$/);
  assert.match(pin.skillSha512, /^[0-9a-f]{128}$/);
  assert.equal(sha512(pinnedBytes), pin.skillSha512);
});

test("the pinned upstream skill matches both its object pin and its content pin", () => {
  assert.equal(pinnedObjectMatches(store(pin.skillBlob, pinnedBytes), skill, skillPin), true);
});

test("changed skill bytes under the pinned Git object id are rejected by the content pin", () => {
  const flipped = Buffer.from(pinnedBytes);
  flipped[0] ^= 0x20;
  assert.equal(pinnedObjectMatches(store(pin.skillBlob, flipped), skill, skillPin), false);
  const extended = Buffer.concat([pinnedBytes, Buffer.from("\n")]);
  assert.equal(pinnedObjectMatches(store(pin.skillBlob, extended), skill, skillPin), false);
});

test("the pinned skill bytes under another Git object id are rejected: the content pin does not replace the object pin", () => {
  assert.equal(pinnedObjectMatches(store("0".repeat(40), pinnedBytes), skill, skillPin), false);
  assert.equal(pinnedObjectMatches(store(null, pinnedBytes), skill, skillPin), false);
});

test("a missing or malformed content pin is rejected; the object id alone never suffices", () => {
  for (const value of [undefined, "", pin.skillSha512.toUpperCase(), pin.skillSha512.slice(0, 127), `sha512-${pin.skillSha512}`]) {
    assert.equal(pinnedObjectMatches(store(pin.skillBlob, pinnedBytes), skill, { blob: pin.skillBlob, sha512: value }), false, String(value));
  }
});

test("scripts/pin.mjs refuses an upstream.json whose skill content pin or skill object pin is wrong or missing", async () => {
  // The same object store scripts/pin.mjs used for this checkout: WALLETWALL_COPILOT_DIR when set, else .upstream/copilot.git.
  const source = process.env.WALLETWALL_COPILOT_DIR ? resolve(process.env.WALLETWALL_COPILOT_DIR) : join(root, ".upstream", "copilot.git");
  const changed = `${pin.skillSha512.slice(0, -1)}${pin.skillSha512.endsWith("0") ? "1" : "0"}`;
  const dir = await mkdtemp(join(tmpdir(), "walletwall-pin-"));
  try {
    for (const [field, value] of [["skillSha512", changed], ["skillSha512", undefined], ["skillBlob", "0".repeat(40)]]) {
      await writeFile(join(dir, "upstream.json"), `${JSON.stringify({ ...pin, [field]: value }, null, 2)}\n`);
      const run = spawnSync(process.execPath, [join(root, "scripts", "pin.mjs")], {
        cwd: dir,
        env: { ...process.env, WALLETWALL_COPILOT_DIR: source },
        encoding: "utf8",
      });
      assert.equal(run.status, 1, `${field}=${value}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /Pinned skill or icon integrity mismatch\./, `${field}=${value}`);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
