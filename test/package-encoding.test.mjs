import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// The release path of scripts/package.py, run in the working directory: argv = scripts folder, release config, ZIP.
// Only the Agent Plugins schema validation is replaced: it needs the schemas `npm run package` fetches, and the
// encoding of text the packager reads and writes is what this test checks.
const release = `
import sys
sys.path.insert(0, sys.argv[1])
import package
package.subprocess.run = lambda *args, **kwargs: None
sys.argv = ["package.py", "--release-config", sys.argv[2], "--out", sys.argv[3]]
package.main()
`;
// UTF-8 mode, and the platform's legacy locale encoding: ASCII under the C locale on POSIX, the ANSI code page on Windows.
const modes = {
  utf8: { args: ["-X", "utf8"], env: {} },
  legacy: { args: ["-X", "utf8=0"], env: { LC_ALL: "C", LANG: "C", PYTHONCOERCECLOCALE: "0", PYTHONUTF8: "0" } },
};
const host = "https://walletwall-release-check.synthetic";
const developer = "Éditeur vérifié";

test("scripts/package.py writes the same ZIP and SHA-512 sidecar in Python's UTF-8 mode and under a legacy locale encoding", async () => {
  const dir = await mkdtemp(join(tmpdir(), "walletwall-package-"));
  try {
    for (const path of ["plugin", "dist/fixtures", ".upstream/source/docs/claude-directory/icon.png", "upstream.json", "LICENSE", "NOTICE", "TRADEMARKS.md"]) {
      await cp(join(root, path), join(dir, path), { recursive: true });
    }
    // Non-ASCII text in every file the packager reads as text, so that a decoding difference cannot hide.
    const pluginPath = join(dir, "plugin", "plugin.json");
    const plugin = JSON.parse(await readFile(pluginPath, "utf8"));
    plugin.extensions["com.openai"].interface.longDescription += " Vérification des données fournies.";
    await writeFile(pluginPath, `${JSON.stringify(plugin, null, 2)}\n`);
    const casesPath = join(dir, "plugin", "review-cases.json");
    const cases = JSON.parse(await readFile(casesPath, "utf8"));
    cases.positive[0].description += " Résumé préparé.";
    await writeFile(casesPath, `${JSON.stringify(cases, null, 2)}\n`);
    const config = {
      mcp_url: `${host}/mcp`, demo_url: `${host}/demo`, fixtures_url: `${host}/fixtures`, developer_name: developer,
      websiteURL: `${host}/`, supportURL: `${host}/support`, privacyPolicyURL: `${host}/privacy`, termsOfServiceURL: `${host}/terms`,
    };
    await writeFile(join(dir, "release.json"), `${JSON.stringify(config, null, 2)}\n`);

    const outputs = {};
    for (const [mode, { args, env }] of Object.entries(modes)) {
      await mkdir(join(dir, mode));
      const zip = join(dir, mode, "walletwall-openai.zip");
      // -B: importing the packager must not leave scripts/__pycache__ in the checkout that is packaged.
      const run = spawnSync("python3", ["-B", ...args, "-c", release, join(root, "scripts"), join(dir, "release.json"), zip], {
        cwd: dir,
        env: { ...process.env, ...env },
        encoding: "utf8",
      });
      assert.equal(run.status, 0, `${mode}: ${run.stdout}${run.stderr}`);
      outputs[mode] = { zip: await readFile(zip), sidecar: await readFile(`${zip}.sha512`) };
    }

    const { utf8, legacy } = outputs;
    for (const text of [developer, "Vérification des données fournies.", "Résumé préparé."]) {
      assert.ok(utf8.zip.includes(Buffer.from(text, "utf8")), `the archive stores ${text} as UTF-8`);
    }
    assert.ok(legacy.zip.equals(utf8.zip), "the archive bytes depend on the locale encoding");
    const line = `${createHash("sha512").update(utf8.zip).digest("hex")}  walletwall-openai.zip\n`;
    assert.equal(utf8.sidecar.toString("latin1"), line);
    assert.equal(legacy.sidecar.toString("latin1"), line);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
