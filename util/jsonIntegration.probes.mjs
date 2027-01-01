// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import test from "node:test";
import { promisify } from "node:util";
import {
  resolveJsonQualityPolicy,
  resolveJsonSourceContract,
} from "@hadden-industries/json-quality";
import { openRepositoryJsonSession } from "./runRepositoryJsonQuality.mjs";
import { verifyBundledJsonCoverage } from "./verifyGeneratedRepositoryJson.mjs";

const policy = resolveJsonQualityPolicy(
  JSON.parse(readFileSync(new URL("../.json-quality.json", import.meta.url))),
);
const runNode = promisify(execFile);

function contractFor(path) {
  return resolveJsonSourceContract(path, policy, { tracked: true });
}

test("the repository session budgets for the corpus index within five minutes", async () => {
  const session = await openRepositoryJsonSession();
  try {
    // Inspect the effective controls without repeating the full CI scan.
    for await (const event of session.check()) {
      assert.equal(event.type, "execution");
      const { maxManagedMemoryBytes, maxCheckTimeMs } = event.resources.runtime;
      assert.equal(maxManagedMemoryBytes, String(2 * 1024 ** 3));
      assert.equal(maxCheckTimeMs, String(5 * 60 * 1000));
      return;
    }
    assert.fail("Missing JSON Quality execution event");
  } finally {
    await session.close();
  }
});

test("tracked JSON keeps its owner's presentation and rewrite policy", () => {
  const vectors = "packages/vowl/conformance/vectors/named-class-structural/";
  for (const [path, presentation] of [
    [
      "src/ontology-loading/contracts/ontology-archive-capture.v1.schema.json",
      "prettier-json",
    ],
    [vectors + "source.json", "prettier-json"],
    [vectors + "ids.json", "prettier-json"],
    [vectors + "canonical.json", "producer-json-compact-body"],
  ]) {
    const contract = contractFor(path);
    assert.equal(contract.excludeUntrackedSources, false, path);
    assert.equal(contract.formatContract, presentation, path);
    assert.equal(contract.allowSourceRewrites, false, path);
    assert.equal(contract.normalization, "NFC", path);
    assert.equal(contract.expected, undefined, path);
    assert.equal(contract.nfcExemptStringValues, undefined, path);
  }
  assert.equal(contractFor(".mcp.json").excludeUntrackedSources, false);
});

test("NFC exemptions apply only to the approved value and JSONL record", () => {
  const corpus = "packages/vowl/conformance/supplemental/";
  const document = contractFor(
    corpus + "negative/vectors/language-non-ascii-subtag/source.json",
  );
  assert.equal(document.normalization, "NFC");
  assert.deepEqual(
    document.nfcExemptStringValues.map(({ pointer, record }) => ({
      pointer,
      record,
    })),
    [{ pointer: "/structural/constructs/0/value/language", record: undefined }],
  );

  const records = contractFor(corpus + "compatible-artifact-v2/vectors.jsonl");
  assert.equal(records.normalization, "NFC");
  assert.deepEqual(
    records.nfcExemptStringValues.map(({ pointer }) => pointer),
    [
      "/source/qualifications/sourceStatements/0/object/value/lexical",
      "/permuted/qualifications/sourceStatements/0/object/value/lexical",
      "/expectedUtf8",
      "/baseNQuads",
      "/canonicalNQuads",
    ],
  );
  for (const pin of records.nfcExemptStringValues) {
    assert.deepEqual(pin.record, {
      pointer: "/id",
      value: "literal-unicode-spelling-b",
    });
  }
});

test("bundled coverage requires each path once and a successful repository result", async () => {
  const paths = ["corpus/a.json", "corpus/b.json"];
  const sources = paths.map((path) => ({ type: "source", path }));
  const terminal = { type: "execution-terminal", contractSatisfied: true };

  assert.equal(
    await verifyBundledJsonCoverage([...sources, terminal], paths),
    2,
  );
  await assert.rejects(
    verifyBundledJsonCoverage([sources[0], terminal], paths),
    /Missing bundled JSON member.*corpus\/b\.json/u,
  );
  await assert.rejects(
    verifyBundledJsonCoverage([...sources, sources[0], terminal], paths),
    /Duplicate bundled JSON member.*corpus\/a\.json/u,
  );
  await assert.rejects(
    verifyBundledJsonCoverage(sources, paths),
    /repository check did not complete/u,
  );
  await assert.rejects(
    verifyBundledJsonCoverage(
      [...sources, { ...terminal, contractSatisfied: false }],
      paths,
    ),
    /repository contract failed/u,
  );
});

test("the paired post-build CLI checks the manifest and JSON in each layout", async () => {
  // Windows can report tmpdir() as an 8.3 short path, which realpath expands.
  // The verifier refuses any manifest path that realpath changes, so start
  // from the canonical directory, as the static-site build probes do.
  const scratch = await mkdtemp(
    join(await realpath(tmpdir()), "webvowl-json-output-"),
  );
  try {
    const root = join(scratch, "vite-output");
    const asset = "data/new_ontology.json";
    await mkdir(join(root, "data"), { recursive: true });
    await mkdir(join(root, ".vite"));
    const data = '{\n  "value": 1\n}\n';
    await writeFile(join(root, asset), data);
    await writeFile(join(root, "operator.txt"), "unowned");
    const sha256 = createHash("sha256").update(data).digest("hex");
    const viteManifest = join(root, ".vite", "webvowl-generated-assets.json");
    await writeFile(
      viteManifest,
      JSON.stringify(
        {
          schemaVersion: 2,
          files: [asset],
          hashes: { [asset]: sha256 },
          directories: ["data"],
        },
        null,
        2,
      ) + "\n",
    );
    const fixture = join(scratch, "ci-release-fixture");
    const fixtureRoot = join(fixture, "dist");
    const fixtureManifest = join(fixture, "release-manifest.json");
    await runNode(process.execPath, [
      "util/createGeneratedJsonCiFixture.mjs",
      root,
      viteManifest,
      fixture,
    ]);
    assert.deepEqual((await readdir(fixture)).sort(), [
      "dist",
      "release-manifest.json",
    ]);
    assert.deepEqual(await readdir(fixtureRoot), ["data"]);
    assert.equal(await readFile(join(fixtureRoot, asset), "utf8"), data);
    const copied = JSON.parse(await readFile(fixtureManifest, "utf8"));
    assert.equal(copied.siteId, "webvowl-ci-fixture");
    assert.deepEqual(
      copied.files.map(({ path, sha256 }) => [path, sha256]),
      [[asset, sha256]],
    );
    const viteArgs = ["--public-root", root, "--vite-manifest", viteManifest];
    const releaseArgs = ["--release-manifest", fixtureManifest];
    const run = (args) =>
      runNode(process.execPath, [
        "util/verifyGeneratedRepositoryJson.mjs",
        ...args,
      ]);
    const pairedArgs = [
      ...viteArgs,
      "--release-public-root",
      fixtureRoot,
      ...releaseArgs,
    ];
    await assert.rejects(run([...viteArgs, ...releaseArgs]), /Usage:/u);
    await assert.rejects(
      run([...viteArgs, "--release-public-root", fixtureRoot]),
      /Usage:/u,
    );
    const invalid = '{ "value": }\n';
    const invalidDigest = createHash("sha256").update(invalid).digest("hex");
    for (const [publicRoot, manifestPath, error] of [
      [
        root,
        viteManifest,
        /contract failed for webvowl-generated-assets\.json/u,
      ],
      [
        fixtureRoot,
        fixtureManifest,
        /contract failed for release-manifest\.json/u,
      ],
    ]) {
      const original = await readFile(manifestPath, "utf8");
      await writeFile(manifestPath, '{ "schemaVersion": }\n');
      await assert.rejects(run(pairedArgs), error);

      const manifest = JSON.parse(original);
      if (manifest.schemaVersion === 1) {
        manifest.files[0].sha256 = invalidDigest;
        manifest.files[0].size = Buffer.byteLength(invalid);
      } else {
        manifest.hashes[asset] = invalidDigest;
      }
      const assetPath = join(publicRoot, asset);
      await writeFile(assetPath, invalid);
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
      await assert.rejects(
        run(pairedArgs),
        /JSON Quality contract failed for data\/new_ontology\.json/u,
      );
      await writeFile(assetPath, data);
      await writeFile(manifestPath, original);
    }
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("repository CLI adapter binds root and package scripts select explicit all-file writes", async () => {
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(manifest.scripts["format:json:check"], undefined);
  assert.equal(
    manifest.scripts["check:json"],
    "node util/runRepositoryJsonQuality.mjs check",
  );
  assert.equal(
    manifest.scripts["format:json"],
    "node util/runRepositoryJsonQuality.mjs format --write --all",
  );
  assert.equal(
    manifest.scripts["normalize:json"],
    "node util/runRepositoryJsonQuality.mjs normalize --write --all",
  );
  for (const pattern of [
    ".git/**",
    "**/node_modules/**",
    ".venv/**",
    ".ruff_cache/**",
    "**/__pycache__/**",
    ".agent-tools/**",
    ".agents/skills/**",
    ".claude/skills/**",
    ".sdlc/**",
  ]) {
    assert.ok(policy.exclude.includes(pattern), pattern);
  }
  await assert.rejects(
    runNode(process.execPath, [
      "util/runRepositoryJsonQuality.mjs",
      "check",
      "--root",
      tmpdir(),
    ]),
    (error) => error.code === 2,
  );
});
