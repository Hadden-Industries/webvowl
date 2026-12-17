import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, relative, sep } from "node:path";
import process from "node:process";
import test from "node:test";

import { buildStaticSite } from "./index.mjs";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

function findTool(name) {
  const executable = name + (process.platform === "win32" ? ".exe" : "");
  const tool = process.env.PATH?.split(delimiter)
    .map((part) => join(part, executable))
    .find(existsSync);
  assert.ok(tool, `The signed source fixture requires ${executable}.`);
  return realpath(tool);
}

async function fixture(t) {
  const parent = await realpath(tmpdir());
  const scratch = await mkdtemp(join(parent, "static-build-test-"));
  t.after(async () => {
    const name = relative(parent, await realpath(scratch));
    assert.ok(name.startsWith("static-build-test-") && !name.includes(sep));
    await rm(scratch, { recursive: true, force: false });
  });
  const repository = join(scratch, "repo");
  const candidateParent = join(scratch, "candidates");
  const contract = join(scratch, "contract");
  await Promise.all(
    [repository, candidateParent, contract].map((path) => mkdir(path)),
  );
  const gitExecutable = await findTool("git");
  const signingProgram = await findTool("ssh-keygen");
  const node = await realpath(process.execPath);
  const key = join(scratch, "fixture-key");
  const allowedSignersFile = join(scratch, "allowed-signers");
  const globalConfig = join(scratch, "empty-git-config");
  await writeFile(globalConfig, "");
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: globalConfig,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  const git = (...args) =>
    execFileSync(
      gitExecutable,
      [
        "-C",
        repository,
        "-c",
        "user.name=Static build fixture",
        "-c",
        "user.email=fixture@example.test",
        "-c",
        "gpg.format=ssh",
        "-c",
        `gpg.ssh.program=${signingProgram}`,
        "-c",
        `user.signingKey=${key}`,
        ...args,
      ],
      { env, encoding: "utf8", windowsHide: true },
    ).trim();
  execFileSync(signingProgram, ["-q", "-t", "ed25519", "-N", "", "-f", key], {
    windowsHide: true,
  });
  await writeFile(
    allowedSignersFile,
    "fixture@example.test " + (await readFile(key + ".pub", "utf8")),
  );
  const [, fingerprint] = execFileSync(signingProgram, ["-lf", key + ".pub"], {
    encoding: "utf8",
    windowsHide: true,
  }).split(/\s+/u);
  git("init", "--quiet");
  const index = join(repository, "index.html");
  await writeFile(index, "selected source");
  git("add", "index.html");
  git("commit", "-S", "--quiet", "-m", "Record selected fixture bytes");
  const selected = git("rev-parse", "HEAD");
  assert.equal(
    git(
      "-c",
      `gpg.ssh.allowedSignersFile=${allowedSignersFile}`,
      "log",
      "-1",
      "--format=%G? %GF",
      selected,
    ),
    `G ${fingerprint}`,
  );
  await writeFile(index, "newer source");
  git("add", "index.html");
  git("commit", "-S", "--quiet", "-m", "Record a later fixture commit");
  await writeFile(index, "dirty checkout");

  const schemas = {};
  for (const name of [
    "product-receipt.schema.json",
    "release-evidence.schema.json",
    "release-manifest.schema.json",
  ]) {
    const schema = { type: "object", title: name };
    if (name === "release-manifest.schema.json") {
      schema.required = ["files"];
      schema.properties = {
        files: {
          type: "array",
          items: {
            type: "object",
            required: [
              "contentType",
              "contentEncoding",
              "contentDisposition",
              "cacheClass",
            ],
          },
        },
      };
    }
    const bytes = JSON.stringify(schema) + "\n";
    await writeFile(join(contract, name), bytes);
    schemas[name] = digest(bytes);
  }
  const descriptor =
    JSON.stringify({
      schemaVersion: 1,
      semantics: {
        dispositionParameterNames: "case-insensitive-unique",
        productEvidenceDirectory: "product-evidence",
        productReceiptSuffix: ".json",
        nativeReceiptSuffix: ".native",
      },
      schemas,
    }) + "\n";
  await writeFile(join(contract, "contract.json"), descriptor);
  const recipeDriver = join(scratch, "fixture-recipe.mjs");
  const recipe = `
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
export function createDriver(request) {
  if (request.signRelease === false) {
    assert.ok(!request.profile.inputs.some(({id}) => id.startsWith("release-attestor")));
  }
  return (${driver.toString()})(request.fixtureOptions);
}
`;
  await writeFile(recipeDriver, recipe);
  return {
    candidateParent,
    contract: { directory: contract, sha256: digest(descriptor) },
    siteId: "example-site",
    policyRevision: "fixture-v1",
    sourceRepository: "https://example.test/selected-site",
    sourceReviewSha256: digest("reviewed fixture"),
    recipeDriver,
    recipeSha256: digest(recipe),
    fixtureRoot: scratch,
    builderId: "fixture-builder",
    buildType: "https://example.test/build/v1",
    requiredChecks: ["fixture-viewer"],
    source: {
      repository,
      commit: selected,
      paths: ["index.html"],
      gitExecutable,
      allowedSignersFile,
      signingProgram,
      sourceSigners: [fingerprint],
    },
    profile: {
      nodeVersion: process.version,
      platform: process.platform,
      architecture: process.arch,
      inputs: [
        { id: "node", path: node, sha256: await readFile(node).then(digest) },
        {
          id: "git",
          path: gitExecutable,
          sha256: await readFile(gitExecutable).then(digest),
        },
        {
          id: "ssh-keygen",
          path: signingProgram,
          sha256: await readFile(signingProgram).then(digest),
        },
        {
          id: "source-allowed-signers",
          path: allowedSignersFile,
          sha256: await readFile(allowedSignersFile).then(digest),
        },
      ],
    },
  };
}

function driver({
  unexpectedAttestation = false,
  recordScratch,
  fail = false,
  changeAfterCheck = false,
  lateRecipeWrite = false,
  invalidMetadata = false,
  duplicateDisposition = false,
} = {}) {
  let publicRoot;
  return {
    async runRecipe(job) {
      if (recordScratch) {
        await writeFile(
          recordScratch,
          JSON.stringify([job.sourceRoot, job.privateRoot, job.publicRoot]),
        );
      }
      publicRoot = job.publicRoot;
      const source = await readFile(join(job.sourceRoot, "index.html"));
      await writeFile(join(job.publicRoot, "index.html"), source);
      return [
        {
          path: "index.html",
          contentType: "text/html; charset=utf-8",
          contentEncoding: invalidMetadata ? undefined : null,
          contentDisposition: duplicateDisposition
            ? "attachment; filename=a; FILENAME=b"
            : "inline",
          cacheClass: "revalidate",
          references: [],
        },
      ];
    },
    async qualify({
      privateRoot,
      publicRoot: frozenRoot,
      files,
      manifestPath,
      manifestSha256,
    }) {
      if (fail) throw new Error("Independent product check refused.");
      if (unexpectedAttestation) {
        await writeFile(
          join(dirname(manifestPath), "release-attestation.jsonl"),
          "unexpected",
        );
      }
      assert.notEqual(frozenRoot, publicRoot);
      assert.equal(digest(await readFile(manifestPath)), manifestSha256);
      assert.equal(
        digest(await readFile(join(frozenRoot, "index.html"))),
        files[0].sha256,
      );
      const receiptPath = join(privateRoot, "viewer-proof.json");
      await writeFile(receiptPath, JSON.stringify(files));
      return [
        {
          name: "fixture-viewer",
          status: "passed",
          releaseManifestSha256: manifestSha256,
          receiptPath,
        },
      ];
    },
    async attest({
      manifestPath,
      evidencePath,
      manifestSha256,
      evidenceSha256,
    }) {
      assert.equal(digest(await readFile(manifestPath)), manifestSha256);
      assert.equal(digest(await readFile(evidencePath)), evidenceSha256);
      if (lateRecipeWrite)
        await writeFile(join(publicRoot, "index.html"), "changed");
      if (changeAfterCheck)
        await writeFile(
          join(dirname(manifestPath), "dist", "index.html"),
          "changed",
        );
      // Only a test of the issuer interface. The publication verifier will reject it.
      return Buffer.from('{"syntheticTestOnly":true}\n');
    },
  };
}

test(
  "Windows isolates native scratch from long candidate paths",
  { skip: process.platform !== "win32" },
  async (t) => {
    const request = await fixture(t);
    const candidateParent = join(
      request.candidateParent,
      "deep".repeat(32),
      "path".repeat(32),
    );
    await mkdir(candidateParent, { recursive: true });
    assert.ok(candidateParent.length > 260);
    for (const fail of [false, true]) {
      const recordScratch = join(request.fixtureRoot, "observed-" + fail);
      const build = buildStaticSite({
        ...request,
        candidateParent,
        fixtureOptions: { recordScratch, fail },
      });
      if (fail) {
        await assert.rejects(build, /product check refused/u);
      } else {
        const { candidateRoot } = await build;
        assert.equal(dirname(candidateRoot), candidateParent);
        assert.equal(
          await readFile(join(candidateRoot, "dist", "index.html"), "utf8"),
          "selected source",
        );
      }
      for (const path of JSON.parse(await readFile(recordScratch, "utf8"))) {
        assert.equal(dirname(dirname(path)), await realpath(tmpdir()));
        assert.equal(existsSync(dirname(path)), false);
      }
      assert.equal((await readdir(candidateParent)).length, 1);
    }
  },
);

test("unsigned requests ignore detached tooling without changing the caller profile", async (t) => {
  const request = await fixture(t);
  const base = await buildStaticSite({ ...request, signRelease: false });
  const inputs = [
    ...request.profile.inputs,
    ...["release-attestor", "release-attestor-settings"].map((id) => ({
      id,
      path: join(request.fixtureRoot, id),
      sha256: digest("missing"),
    })),
  ];
  const profile = { ...request.profile, inputs };
  const build = await buildStaticSite({
    ...request,
    profile,
    signRelease: false,
  });
  assert.equal(build.evidenceSha256, base.evidenceSha256);
  assert.equal(profile.inputs.length, request.profile.inputs.length + 2);
  await assert.rejects(
    () => buildStaticSite({ ...request, profile }),
    /ENOENT/,
  );
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        signRelease: false,
        profile: {
          ...profile,
          inputs: inputs.filter(({ id }) => id !== "ssh-keygen"),
        },
      }),
    /ssh-keygen/,
  );
});

test("unsigned candidates refuse attestations left by qualification", async (t) => {
  const request = await fixture(t);
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        signRelease: false,
        fixtureOptions: { unexpectedAttestation: true },
      }),
    /attestation/i,
  );
  assert.deepEqual(await readdir(request.candidateParent), []);
});

function useTemp(t, path, names = ["TEMP"]) {
  for (const name of names) {
    const saved = process.env[name];
    process.env[name] = path;
    t.after(() => {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    });
  }
}

function zipProbeRoots(root) {
  // Aim for 139 and 140 characters, keeping both paths below the fixture root.
  const padding = "x".repeat(Math.max(1, 138 - root.length));
  return [join(root, padding), join(root, padding + "x")];
}

test("ZIP probe roots stay distinct at the old padding boundary", () => {
  for (const length of [137, 138, 139, 150]) {
    const root = "a".repeat(length);
    const [temp, candidate] = zipProbeRoots(root);
    assert.equal(dirname(temp), root);
    assert.equal(dirname(candidate), root);
    assert.notEqual(temp, root);
    assert.equal(candidate.length, temp.length + 1);
  }
});

test(
  "Windows keeps the native ZIP path below MAX_PATH for similar roots",
  { skip: process.platform !== "win32" },
  async (t) => {
    const request = await fixture(t);
    const [temp, candidateParent] = zipProbeRoots(request.fixtureRoot);
    const zipName = ".webvowl-00000000-0000-0000-0000-000000000000.zip.pending";
    if (
      join(temp, ".ssb-" + "x".repeat(16), "private", zipName).length >= 260
    ) {
      return t.skip(
        "Fixture root leaves no room for a native ZIP path below MAX_PATH.",
      );
    }
    await mkdir(temp);
    await mkdir(candidateParent);
    useTemp(t, temp);
    const recordScratch = join(request.fixtureRoot, "scratch");
    await buildStaticSite({
      ...request,
      candidateParent,
      fixtureOptions: { recordScratch },
    });
    const [, privateRoot] = JSON.parse(await readFile(recordScratch, "utf8"));
    const zip = join(privateRoot, zipName);
    assert.ok(zip.length < 260, zip);
  },
);

test(
  "Windows verifies signed source when all temporary paths are stale",
  { skip: process.platform !== "win32" },
  async (t) => {
    const request = await fixture(t);
    const missing = join(request.fixtureRoot, "missing");
    const names = ["TEMP", "TMP", "TMPDIR"];
    useTemp(t, missing, names);
    const result = await buildStaticSite(request);
    assert.equal(result.sourceCommit, request.source.commit);
    for (const name of names) assert.equal(process.env[name], missing);
    assert.equal(existsSync(missing), false);
  },
);

test(
  "Windows falls back to local scratch for a stale TEMP",
  { skip: process.platform !== "win32" },
  async (t) => {
    const request = await fixture(t);
    useTemp(t, join(request.fixtureRoot, "missing"));
    const recordScratch = join(request.fixtureRoot, "scratch");
    await buildStaticSite({ ...request, fixtureOptions: { recordScratch } });
    const [, privateRoot] = JSON.parse(await readFile(recordScratch, "utf8"));
    assert.equal(dirname(dirname(privateRoot)), request.candidateParent);
  },
);

test(
  "Windows reports only retained directories after cleanup failures",
  { skip: process.platform !== "win32" },
  async (t) => {
    const request = await fixture(t);
    useTemp(t, request.fixtureRoot);
    const remove = fsPromises.rm;
    const locked = new Set();
    const mock = t.mock.method(fsPromises, "rm", async (path, options) => {
      if (locked.has(dirname(path)))
        throw Object.assign(new Error("locked"), { code: "EBUSY" });
      return remove(path, options);
    });
    syncBuiltinESMExports();
    try {
      for (const roots of [
        [request.fixtureRoot],
        [request.candidateParent],
        [request.fixtureRoot, request.candidateParent],
      ]) {
        locked.clear();
        roots.forEach((root) => locked.add(root));
        const result = await buildStaticSite(request);
        assert.ok(existsSync(result.scratchCleanupPending));
        assert.deepEqual(
          result.scratchCleanupPaths.map(dirname).sort(),
          roots.sort(),
        );
        for (const path of result.scratchCleanupPaths)
          assert.ok(existsSync(path));
      }
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  },
);

test("unsigned releases skip only the detached attestation", async (t) => {
  const request = await fixture(t);
  const build = await buildStaticSite({
    ...request,
    signRelease: false,
    fixtureOptions: { changeAfterCheck: true },
  });
  assert.equal(build.releaseSigned, false);
  assert.equal(
    existsSync(join(build.candidateRoot, "release-attestation.jsonl")),
    false,
  );
  const evidence = await readFile(
    join(build.candidateRoot, "release-evidence.json"),
  );
  assert.equal(digest(evidence), build.evidenceSha256);
  assert.equal(
    JSON.parse(evidence).releaseManifestSha256,
    build.manifestSha256,
  );
  await assert.rejects(
    () => buildStaticSite({ ...request, signRelease: "false" }),
    /boolean/,
  );
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        signRelease: false,
        fixtureOptions: { fail: true },
      }),
    /product check refused/u,
  );
});

test("one signed local commit produces the same sealed public bytes in concurrent attempts", async (t) => {
  const request = await fixture(t);
  const [first, second] = await Promise.all([
    buildStaticSite(request),
    buildStaticSite({ ...request, fixtureOptions: { lateRecipeWrite: true } }),
  ]);
  assert.notEqual(first.candidateRoot, second.candidateRoot);
  assert.equal(first.releaseSigned, true);
  assert.ok(existsSync(join(first.candidateRoot, "release-attestation.jsonl")));
  assert.equal(first.manifestSha256, second.manifestSha256);
  const publicFile = (build) => join(build.candidateRoot, "dist", "index.html");
  assert.equal(await readFile(publicFile(first), "utf8"), "selected source");
  assert.equal(await readFile(publicFile(second), "utf8"), "selected source");
  const manifest = JSON.parse(
    await readFile(join(first.candidateRoot, "release-manifest.json")),
  );
  assert.equal(manifest.files[0].sha256, digest("selected source"));
  assert.equal(
    await readFile(join(request.source.repository, "index.html"), "utf8"),
    "dirty checkout",
  );
  const evidence = JSON.parse(
    await readFile(join(first.candidateRoot, "release-evidence.json")),
  );
  assert.equal(evidence.sourceCommit, request.source.commit);
  assert.equal(evidence.sourceSigner, request.source.sourceSigners[0]);
  assert.equal(
    evidence.checks["fixture-viewer"].releaseManifestSha256,
    first.manifestSha256,
  );
  const receiptHash = evidence.checks["fixture-viewer"].receiptSha256;
  const receiptBytes = await readFile(
    join(first.candidateRoot, "product-evidence", receiptHash + ".json"),
  );
  assert.equal(digest(receiptBytes), receiptHash);
  const proof = JSON.parse(receiptBytes);
  assert.equal(proof.checkId, "fixture-viewer");
  const nativeReceipt = await readFile(
    join(
      first.candidateRoot,
      "product-evidence",
      proof.nativeReceiptSha256 + ".native",
    ),
  );
  assert.equal(digest(nativeReceipt), proof.nativeReceiptSha256);
  assert.deepEqual((await readdir(request.candidateParent)).length, 2);
});

test("refusing the signer, verdict or exact bytes preserves the previous candidate", async (t) => {
  const request = await fixture(t);
  const previous = await buildStaticSite(request);
  const wrongSigner = {
    ...request,
    source: {
      ...request.source,
      sourceSigners: ["SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"],
    },
  };
  await assert.rejects(() => buildStaticSite(wrongSigner), /sign/i);
  await assert.rejects(
    () => buildStaticSite({ ...request, fixtureOptions: { fail: true } }),
    /product check refused/u,
  );
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        fixtureOptions: { changeAfterCheck: true },
      }),
    /Candidate bytes changed/u,
  );
  assert.equal((await readdir(request.candidateParent)).length, 1);
  assert.equal(
    await readFile(join(previous.candidateRoot, "dist", "index.html"), "utf8"),
    "selected source",
  );
});

test("the public build entry refuses an unapproved driver, malformed manifest, and source checkout destination", async (t) => {
  const request = await fixture(t);
  await assert.rejects(
    () => buildStaticSite({ ...request, recipeSha256: digest("stale driver") }),
    /driver differs/u,
  );
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        fixtureOptions: { invalidMetadata: true },
      }),
    /release-manifest.*required property/u,
  );
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        fixtureOptions: { duplicateDisposition: true },
      }),
    /Content-Disposition repeats parameter 'filename'/u,
  );
  const inside = join(request.source.repository, "local-candidates");
  await mkdir(inside);
  await assert.rejects(
    () =>
      buildStaticSite({
        ...request,
        candidateParent: inside,
        source: {
          ...request.source,
          repository: join(request.source.repository, ".git"),
        },
      }),
    /outside the source checkout/u,
  );
  assert.deepEqual(await readdir(inside), []);
});

test("the builder refuses an unpinned Git executable before consulting it", async (t) => {
  const request = await fixture(t);
  const source = {
    ...request.source,
    gitExecutable: join(request.fixtureRoot, "unapproved-git"),
  };
  await assert.rejects(
    () => buildStaticSite({ ...request, source }),
    /pin the selected source verification input: git/u,
  );
});

test(
  "the builder rejects a source path that resolves to different executable bytes",
  {
    skip: process.platform === "win32",
  },
  async (t) => {
    const request = await fixture(t);
    const directory = join(request.fixtureRoot, "selected");
    const different = join(request.fixtureRoot, "different");
    await mkdir(directory);
    await mkdir(join(different, "child"), { recursive: true });
    const approved = join(directory, "git");
    await writeFile(approved, "approved fixture");
    await writeFile(join(different, "git"), "different fixture");
    await symlink(join(different, "child"), join(directory, "linked"), "dir");
    const gitExecutable = directory + "/linked/../git";
    const profile = {
      ...request.profile,
      inputs: request.profile.inputs.map((entry) =>
        entry.id === "git"
          ? { ...entry, path: approved, sha256: digest("approved fixture") }
          : entry,
      ),
    };
    await assert.rejects(
      () =>
        buildStaticSite({
          ...request,
          profile,
          source: { ...request.source, gitExecutable },
        }),
      /pin the selected source verification input: git/u,
    );
  },
);

test("the builder can read a gitfile without using it as a working directory", async (t) => {
  const request = await fixture(t);
  const gitfile = join(request.fixtureRoot, "worktree.gitfile");
  await writeFile(
    gitfile,
    "gitdir: " + join(request.source.repository, ".git") + "\n",
  );
  const result = await buildStaticSite({
    ...request,
    source: { ...request.source, repository: gitfile },
  });
  assert.equal(result.sourceCommit, request.source.commit);
});
