import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "yaml";
import { ubuntuRunner } from "./runnerPolicy.mjs";
import { syncActionVersions } from "./syncActionVersions.mjs";
import { projectUbuntuRunners } from "./syncUbuntuRunners.mjs";

const workflow = parse(
  readFileSync(
    new URL("../.github/workflows/webvowl-ci.yml", import.meta.url),
    "utf8",
  ),
);
const gate = workflow.jobs.required.steps.find((step) =>
  step.run?.endsWith(" gate"),
);

test("each workflow uses the action pins from the shared catalog", () => {
  expect(() => syncActionVersions()).not.toThrow();
});

const oldPin = { tag: "v1.0.0", revision: "a".repeat(40) };
const newPin = { tag: "v1.1.0", revision: "b".repeat(40) };

function versionedWorkflow(step, job = step) {
  return `on:
  workflow_dispatch:
    inputs:
      uses:
        type: string
jobs:
  build:
    runs-on: ubuntu-latest
    env:
      uses: actions/example@${oldPin.revision}
    steps:
      - uses: actions/example@${step.revision} # ${step.tag}
      - { uses: actions/example@${step.revision} } # ${step.tag}
      - uses: >- # ${step.tag}
          actions/example@${step.revision}
        with: {key: value}
  flow:
    runs-on: ubuntu-latest
    steps: [
      {uses: actions/example@${step.revision}}, # ${step.tag}
      {uses: actions/example@${step.revision}} # ${step.tag}
    ]
  reuse:
    uses: actions/example/.github/workflows/reusable.yml@${job.revision} # ${job.tag}
`;
}

function withActionPins(source, check) {
  const root = mkdtempSync(join(tmpdir(), "webvowl-action-pins-"));
  const directory = pathToFileURL(root + sep);
  try {
    mkdirSync(new URL("workflows/", directory));
    const catalog = new URL("action-versions.json", directory);
    const workflowFile = new URL(
      "workflows/release%23nightly%25.yml",
      directory,
    );
    writeFileSync(
      catalog,
      JSON.stringify({
        schemaVersion: 1,
        actions: { "actions/example": oldPin },
      }),
    );
    writeFileSync(workflowFile, source);
    check({ directory, catalog, workflowFile });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the action catalog adopts consistent proposed pins and projects only action references", () => {
  const proposed = versionedWorkflow(newPin);
  withActionPins(proposed, ({ directory, catalog, workflowFile }) => {
    expect(() => syncActionVersions({ directory })).toThrow(/drift/);
    syncActionVersions({ directory, mode: "adopt" });
    expect(JSON.parse(readFileSync(catalog, "utf8")).actions).toEqual({
      "actions/example": newPin,
    });
    expect(readFileSync(workflowFile, "utf8")).toBe(proposed);
    writeFileSync(
      workflowFile,
      versionedWorkflow(oldPin).replace(`} # ${oldPin.tag}`, "}"),
    );
    syncActionVersions({ directory, mode: "write" });
    expect(readFileSync(workflowFile, "utf8")).toBe(proposed);
    syncActionVersions({ directory });
  });
});

test("action adoption rejects inconsistent workflow proposals before writing", () => {
  withActionPins(
    versionedWorkflow(newPin, oldPin),
    ({ directory, catalog }) => {
      const original = readFileSync(catalog, "utf8");
      expect(() => syncActionVersions({ directory, mode: "adopt" })).toThrow(
        /disagree/,
      );
      expect(readFileSync(catalog, "utf8")).toBe(original);
    },
  );
});

test("each workflow projects its Ubuntu selectors from the same release", () => {
  const alternate =
    ubuntuRunner === "ubuntu-24.04" ? "ubuntu-26.04" : "ubuntu-24.04";
  const selectors = { codeql: 3, "dependency-review": 1, "webvowl-ci": 7 };
  for (const [name, count] of Object.entries(selectors)) {
    const source = readFileSync(
      new URL("../.github/workflows/" + name + ".yml", import.meta.url),
      "utf8",
    );
    const stale = source.replaceAll(ubuntuRunner, alternate);
    expect(source.split(ubuntuRunner)).toHaveLength(count + 1);
    expect(projectUbuntuRunners(name, source)).toBe(source);
    expect(projectUbuntuRunners(name, source, alternate)).toBe(stale);
    expect(projectUbuntuRunners(name, stale)).toBe(source);
  }
});

test("the Ubuntu projector rejects unregistered jobs before generation", () => {
  const source = readFileSync(
    new URL("../.github/workflows/codeql.yml", import.meta.url),
    "utf8",
  );
  const changed =
    source.trimEnd() +
    "\n  extra: {runs-on: ubuntu-24.04, steps: [{run: echo extra}]}\n";
  expect(() => projectUbuntuRunners("codeql", changed)).toThrow(
    /job inventory differs/,
  );
});

test("Python provisioning preserves the repository selector and isolated locked environment", () => {
  const steps = workflow.jobs.tooling.steps;
  const provisioning = steps.find((step) =>
    step.uses?.startsWith("actions/setup-python@"),
  );
  expect(provisioning.with).toEqual({
    "python-version-file": ".python-version",
  });
  expect(
    readFileSync(new URL("../.python-version", import.meta.url), "utf8").trim(),
  ).toMatch(/^\d+\.\d+\.\d+$/);
  const environment = steps.findIndex(
    (step) => step.run === "python -m venv .venv",
  );
  expect(environment).toBeGreaterThan(steps.indexOf(provisioning));
  expect(steps[environment + 1].run.trim()).toBe(
    "node util/runRepositoryPython.mjs -m pip install --require-hashes --only-binary=:all: --no-binary=PyYAML -r requirements.lock.txt",
  );
});

test("application tests get the standard-library Python that ZIP readback needs", () => {
  const steps = workflow.jobs.application.steps;
  const provisioning = steps.findIndex((step) =>
    step.uses?.startsWith("actions/setup-python@"),
  );
  const environment = steps.findIndex(
    (step) => step.run === "python -m venv .venv",
  );
  const tests = steps.findIndex(
    (step) => step.run === "npm test -- --runInBand",
  );
  expect(steps[provisioning].with).toEqual({
    "python-version-file": "webvowl/.python-version",
  });
  expect(steps[provisioning].uses).toBe(
    workflow.jobs.tooling.steps.find((step) =>
      step.uses?.startsWith("actions/setup-python@"),
    ).uses,
  );
  expect(environment).toBeGreaterThan(provisioning);
  expect(tests).toBeGreaterThan(environment);
});

test("reuse wiring authenticates a bounded immutable receipt and preserves required gate", () => {
  expect(workflow.jobs.scope.permissions).toEqual({
    contents: "read",
    actions: "read",
    "pull-requests": "read",
  });
  expect(workflow.jobs.scope.outputs.reuse).toBe(
    "${{ steps.verify.outputs.reuse }}",
  );
  const download = workflow.jobs.scope.steps.find(
    (step) => step.id === "proof",
  );
  expect(download.with).toMatchObject({
    "artifact-ids": "${{ steps.select.outputs.artifact_id }}",
    "run-id": "${{ steps.select.outputs.run_id }}",
    repository: "Hadden-Industries/webvowl",
    "digest-mismatch": "error",
    "merge-multiple": false,
  });
  expect(download["continue-on-error"]).toBe(true);
  expect(download.with.path).toBe("${{ runner.temp }}/webvowl-ci/download");
  const verifier = workflow.jobs.scope.steps.find(
    (step) => step.id === "verify",
  );
  expect(verifier.env.PROOF_DOWNLOAD_OUTCOME).toBe(
    "${{ steps.proof.outcome }}",
  );
  expect(verifier.env.CI_FULL_CHECKS).toBe("${{ steps.scope.outputs.full }}");
  expect(workflow.jobs.scope.name).toBe("Select relevant checks");
  expect(workflow.jobs.documentation.name).toBe("Markdown checks");
  expect(workflow.jobs.required.name).toBe("WebVOWL application");
  expect(workflow.jobs.tooling.name).toBe("Python tooling (${{ matrix.os }})");
  expect(workflow.jobs.tooling.strategy.matrix.os).toEqual([
    ubuntuRunner,
    "windows-latest",
  ]);
  for (const job of ["application", "tooling", "documentation", "json"]) {
    expect(workflow.jobs[job].if).toContain(
      "needs.scope.outputs.reuse != 'true'",
    );
  }
  expect(workflow.jobs.required.if).toBe("always()");
  expect(gate.env.CI_JOB_RESULTS).toBe("${{ toJSON(needs) }}");
  const upload = workflow.jobs.required.steps.find((step) =>
    step.uses?.startsWith("actions/upload-artifact@"),
  );
  expect(upload.with["retention-days"]).toBe(14);
  expect(upload.with.name).toBe(
    "webvowl-ci-${{ github.run_id }}-${{ github.run_attempt }}",
  );
  const record = workflow.jobs.required.steps.find(
    (step) => step.id === "receipt",
  );
  expect(record.if).toBe("github.event_name == 'pull_request'");
  expect(upload.with.overwrite).toBe(false);
  expect(upload["continue-on-error"]).toBe(true);
});
const bash =
  process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "bash";
function runGate(overrides = {}, command = gate.run) {
  if (command === gate.run) {
    return spawnSync(process.execPath, ["util/ciEvidenceCommand.mjs", "gate"], {
      env: {
        ...process.env,
        CI_JOB_RESULTS: JSON.stringify({
          scope: {
            result: overrides.SCOPE_RESULT ?? "success",
            outputs: { full: overrides.FULL_CHECKS ?? "false", reuse: "false" },
          },
          application: { result: overrides.APPLICATION_RESULT ?? "skipped" },
          tooling: { result: overrides.TOOLING_RESULT ?? "skipped" },
          documentation: {
            result: overrides.DOCUMENTATION_RESULT ?? "success",
          },
          json: { result: overrides.JSON_RESULT ?? "success" },
          corpus: { result: overrides.CORPUS_RESULT ?? "success" },
        }),
      },
      encoding: "utf8",
      windowsHide: true,
    }).status;
  }
  return spawnSync(bash, ["--noprofile", "--norc", "-e", "-c", command], {
    env: {
      ...process.env,
      SCOPE_RESULT: "success",
      FULL_CHECKS: "false",
      APPLICATION_RESULT: "skipped",
      TOOLING_RESULT: "skipped",
      DOCUMENTATION_RESULT: "success",
      ...overrides,
    },
    encoding: "utf8",
    windowsHide: true,
  }).status;
}
test("the required workflow gate admits successful docs-only and full checks", () => {
  expect(runGate()).toBe(0);
  expect(
    runGate({
      FULL_CHECKS: "true",
      APPLICATION_RESULT: "success",
      TOOLING_RESULT: "success",
    }),
  ).toBe(0);
});

test("JSON checking runs on both platforms unless scope verifies PR reuse", () => {
  const json = workflow.jobs.json;
  expect(json).toBeDefined();
  expect(json.needs).toBe("scope");
  expect(json.if).toBe("needs.scope.outputs.reuse != 'true'");
  expect(json.strategy.matrix.os).toEqual([ubuntuRunner, "windows-2025"]);
  expect(workflow.jobs.required.needs).toContain("json");
  expect(workflow.permissions).toEqual({ contents: "read" });
  expect(json.permissions).toBeUndefined();
  const commands = json.steps.map((step) => step.run).filter(Boolean);
  expect(commands.join("\n")).toContain("npm ci --ignore-scripts");
  expect(commands.slice(-3)).toEqual([
    "npm run build:local",
    'node util/createGeneratedJsonCiFixture.mjs deploy deploy/.vite/webvowl-generated-assets.json "${{ runner.temp }}/webvowl-ci-release-fixture"',
    [
      "node util/verifyGeneratedRepositoryJson.mjs",
      "--public-root deploy --vite-manifest deploy/.vite/webvowl-generated-assets.json",
      '--release-public-root "${{ runner.temp }}/webvowl-ci-release-fixture/dist"',
      '--release-manifest "${{ runner.temp }}/webvowl-ci-release-fixture/release-manifest.json"',
    ].join(" "),
  ]);
  expect(
    commands.filter((command) =>
      command.includes("util/verifyGeneratedRepositoryJson.mjs"),
    ),
  ).toHaveLength(1);
});

test("npm exposes local compilation and sealed ZIP packaging without selecting the production controller", () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  expect(scripts["build:local"]).toBe("vite build --mode production");
  expect(scripts.zip).toBe("node util/packageSealedStaticSite.mjs");
  expect(scripts["build:release"]).toBeUndefined();
  expect(scripts.deploy).toBeUndefined();
});

test.each(["failure", "cancelled", "skipped", ""])(
  "the required gate rejects a %s corpus storage job",
  (result) => {
    expect(runGate({ CORPUS_RESULT: result })).not.toBe(0);
  },
);

test("corpus storage executes independently of JSON and application scope reuse", () => {
  const corpus = workflow.jobs.corpus;
  expect(corpus.if).toBeUndefined();
  expect(workflow.jobs.required.needs).toContain("corpus");
  expect(corpus.steps.map((step) => step.run).filter(Boolean)).toEqual([
    "node --test util/corpusStorage.probes.mjs",
    "node packages/vowl/scripts/verify-corpus-storage.mjs",
  ]);
});

test.each(["failure", "cancelled", "skipped", ""])(
  "the required gate rejects a %s JSON job",
  (result) => {
    expect(runGate({ JSON_RESULT: result })).not.toBe(0);
  },
);
test.each([
  { SCOPE_RESULT: "failure" },
  { FULL_CHECKS: "" },
  { DOCUMENTATION_RESULT: "failure" },
  { DOCUMENTATION_RESULT: "cancelled" },
  { FULL_CHECKS: "true" },
  { TOOLING_RESULT: "failure" },
  { APPLICATION_RESULT: "cancelled" },
])(
  "the required gate rejects failed, cancelled or unexpected missing checks: %j",
  (results) => {
    expect(runGate(results)).not.toBe(0);
  },
);

const codeql = parse(
  readFileSync(
    new URL("../.github/workflows/codeql.yml", import.meta.url),
    "utf8",
  ),
);
test.each([
  ["success", "false", "skipped", 0],
  ["success", "true", "success", 0],
  ["failure", "false", "skipped", 1],
  ["success", "true", "skipped", 1],
  ["success", "true", "failure", 1],
  ["success", "true", "cancelled", 1],
  ["success", "", "success", 1],
])(
  "CodeQL gate handles scope %s, full %s, analysis %s",
  (scope, full, analysis, expected) => {
    expect(
      runGate(
        { SCOPE_RESULT: scope, FULL_CHECKS: full, ANALYSIS_RESULT: analysis },
        codeql.jobs.required.steps[0].run,
      ),
    ).toBe(expected);
  },
);
