import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const scripts = join(root, "scripts");

// Drives scripts/exclusive_outputs.py on an archive and its sidecar in a folder, with at most one simulated fault, and
// prints the error it raised and the files left in the folder. argv: scripts folder, scenario, folder.
const harness = `
import errno, json, os, pathlib, sys
sys.path.insert(0, sys.argv[1])
from exclusive_outputs import write_new_files
scenario, folder = sys.argv[2], pathlib.Path(sys.argv[3])
first, second = folder / "archive.bin", folder / "archive.bin.sha512"
real_open, real_unlink = pathlib.Path.open, pathlib.Path.unlink

class FailingWrite:
    """A handle that stores half of what it is given and then fails, as on a full disk."""
    def __init__(self, handle): self.handle = handle
    def __enter__(self): return self
    def __exit__(self, *exc): self.handle.close()
    def fileno(self): return self.handle.fileno()
    def write(self, data):
        self.handle.write(data[: len(data) // 2])
        raise OSError(errno.ENOSPC, "simulated write failure")

def fail_writing(target, before=None):
    def open_(self, *args, **kwargs):
        handle = real_open(self, *args, **kwargs)
        if self != target:
            return handle
        if before:
            before()
        return FailingWrite(handle)
    pathlib.Path.open = open_

if scenario == "archive-write-fails":
    fail_writing(first)
elif scenario in ("sidecar-write-fails", "archive-replaced", "removal-fails", "report-fails"):
    before = None
    if scenario == "archive-replaced":
        (folder / "replacement").write_bytes(b"replacement")
        before = lambda: os.replace(folder / "replacement", first)
    fail_writing(second, before)
    if scenario == "removal-fails":
        def unlink(self, *args, **kwargs):
            if self == first:
                raise PermissionError(errno.EACCES, "simulated removal failure")
            return real_unlink(self, *args, **kwargs)
        pathlib.Path.unlink = unlink
    if scenario == "report-fails":
        class BrokenStderr:
            """Standard error that cannot be written, as with a closed pipe."""
            def write(self, text):
                raise OSError(errno.EPIPE, "simulated report failure")
            def flush(self):
                pass
        sys.stderr = BrokenStderr()
error = None
try:
    write_new_files([(first, b"archive bytes"), (second, b"digest  archive.bin\\n")])
except BaseException as raised:
    error = f"{type(raised).__name__}: {raised}"
sys.stderr = sys.__stderr__
print(json.dumps({"error": error, "files": {p.name: p.read_bytes().decode("latin-1") for p in sorted(folder.iterdir())}}))
`;

async function scenario(name, existing = {}) {
  const dir = await mkdtemp(join(tmpdir(), "walletwall-outputs-"));
  try {
    for (const [file, text] of Object.entries(existing)) await writeFile(join(dir, file), text);
    const run = spawnSync("python3", ["-B", "-c", harness, scripts, name, dir], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    // Standard error is console text: Windows ends its lines with CRLF.
    return { ...JSON.parse(run.stdout), report: run.stderr.replace(/\r\n/g, "\n") };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const removed = (file) => `Removed ${file}, created by this run.`;
const enospc = "OSError: [Errno 28] simulated write failure";

test("both outputs are created with exactly the given bytes, and nothing is reported", async () => {
  const run = await scenario("none");
  assert.deepEqual(run, { error: null, files: { "archive.bin": "archive bytes", "archive.bin.sha512": "digest  archive.bin\n" }, report: "" });
});

test("an existing archive stops the run before anything is created, and is left as it was", async () => {
  const run = await scenario("none", { "archive.bin": "existing archive" });
  assert.match(run.error, /^FileExistsError: /);
  assert.deepEqual(run.files, { "archive.bin": "existing archive" });
  assert.equal(run.report, "");
});

test("an existing sidecar: the archive this run created is removed, the sidecar is left as it was, and the conflict is raised", async () => {
  const run = await scenario("none", { "archive.bin.sha512": "existing sidecar" });
  assert.match(run.error, /^FileExistsError: /);
  assert.deepEqual(run.files, { "archive.bin.sha512": "existing sidecar" });
  assert.equal(run.report, `${removed("archive.bin")}\n`);
});

test("a failed archive write removes the partial archive and raises the write error", async () => {
  const run = await scenario("archive-write-fails");
  assert.deepEqual(run, { error: enospc, files: {}, report: `${removed("archive.bin")}\n` });
});

test("a failed sidecar write removes the partial sidecar, then the archive, and raises the write error", async () => {
  const run = await scenario("sidecar-write-fails");
  assert.deepEqual(run, { error: enospc, files: {}, report: `${removed("archive.bin.sha512")}\n${removed("archive.bin")}\n` });
});

test("an archive replaced by another file during the run is left in place and reported, never removed", async () => {
  const run = await scenario("archive-replaced");
  assert.deepEqual(run, {
    error: enospc,
    files: { "archive.bin": "replacement" },
    report: `${removed("archive.bin.sha512")}\narchive.bin was left in place: the path no longer names the file this run created.\n`,
  });
});

test("a removal that fails is reported, and the original error is still the one raised", async () => {
  const run = await scenario("removal-fails");
  assert.deepEqual(run, {
    error: enospc,
    files: { "archive.bin": "archive bytes" },
    report: `${removed("archive.bin.sha512")}\narchive.bin was created by this run but could not be removed (simulated removal failure); delete it by hand.\n`,
  });
});

test("a report that cannot be written neither stops the cleanup nor replaces the original error", async () => {
  const run = await scenario("report-fails");
  assert.deepEqual(run, { error: enospc, files: {}, report: "" });
});

// The packagers themselves, on the conflict that left the archive behind on Windows: an existing sidecar.
async function conflict(command, archive) {
  const dir = await mkdtemp(join(tmpdir(), "walletwall-outputs-"));
  try {
    await writeFile(join(dir, `${archive}.sha512`), "existing sidecar\n");
    const run = command(join(dir, archive), dir);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /FileExistsError/);
    assert.ok(run.stderr.includes(removed(archive)), run.stderr);
    assert.deepEqual(await readdir(dir), [`${archive}.sha512`]);
    assert.equal(await readFile(join(dir, `${archive}.sha512`), "utf8"), "existing sidecar\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("scripts/host-package.py removes its new archive when the sidecar already exists, and reports it", async () => {
  await conflict((out) => spawnSync("python3", ["-B", join(scripts, "host-package.py"), "--out", out], { cwd: root, encoding: "utf8" }), "walletwall-openai-host.tar.gz");
});

test("scripts/package.py removes its new archive when the sidecar already exists, and reports it", async () => {
  // The release path, with only the Agent Plugins schema validation replaced, as in package-encoding.test.mjs.
  const release = `
import sys
sys.path.insert(0, sys.argv[1])
import package
package.subprocess.run = lambda *args, **kwargs: None
sys.argv = ["package.py", "--release-config", sys.argv[2], "--out", sys.argv[3]]
package.main()
`;
  const host = "https://walletwall-release-check.synthetic";
  const dir = await mkdtemp(join(tmpdir(), "walletwall-outputs-config-"));
  try {
    const config = join(dir, "release.json");
    await writeFile(config, `${JSON.stringify({
      mcp_url: `${host}/mcp`, demo_url: `${host}/demo`, fixtures_url: `${host}/fixtures`, developer_name: "Synthetic cleanup check",
      websiteURL: `${host}/`, supportURL: `${host}/support`, privacyPolicyURL: `${host}/privacy`, termsOfServiceURL: `${host}/terms`,
    })}\n`);
    await conflict((out) => spawnSync("python3", ["-B", "-c", release, scripts, config, out], { cwd: root, encoding: "utf8" }), "walletwall-openai.zip");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
