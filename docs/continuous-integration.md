# Continuous integration

## Select the runtimes

Routine CI and qualification use the exact Node reference in [`.node-version`](../.node-version).
The npm minimum in [`devEngines.packageManager`](../package.json) also supplies the exact npm reference through [the runtime selector](../util/runtimeTargets.mjs).
CI installs and verifies that npm selection before project commands; update the owning declaration once rather than copying a pin into workflows.

For local work, choose a stable Node release supported by the installed npm and locked dependencies, and an npm meeting the manifest's minimum.
Setup checks those requirements without requiring Node to equal the CI reference.
Python keeps its separate minimum/reference in [`.python-version`](../.python-version).

The GitHub Actions workflows and CI evidence checks share the Ubuntu release in [the runner policy](../.github/runner-policy.json).
After a policy edit, run `node util/syncUbuntuRunners.mjs --write` to update the workflow selectors.
The workflow tests check for drift.
Reuse checks the observed image family and requires the expected GitHub labels for jobs that ran.

The [action version catalog](../.github/action-versions.json) owns each workflow action's release tag and commit SHA.
Apply approved version updates to the catalog and run `node util/syncActionVersions.mjs --write` to regenerate the literal `uses` references.
Run `node util/syncActionVersions.mjs --adopt` in the checkout for a reviewed Dependabot proposal.
The command records workflow SHAs and tag comments in the catalog when every reference to an action agrees.
The workflow tests check that those references agree with the catalog.

## Determine which checks apply

For pull requests and pushes to `main`, the [scope selector](../util/selectCiChecks.mjs) compares the event's base commit with the checked-out revision.
Changes limited to root Markdown and Markdown under `docs/` use the documentation path.
A change to `AGENTS.md`, any other changed path, a manual run, or an unavailable comparison triggers full checks.
A source file renamed into documentation still counts as a source change.

| Check                      | Fresh documentation-only run | Fresh full run     |
| -------------------------- | ---------------------------- | ------------------ |
| Markdown                   | Ubuntu                       | Ubuntu             |
| JSON quality               | Ubuntu and Windows           | Ubuntu and Windows |
| Corpus storage             | Ubuntu                       | Ubuntu             |
| Python tooling             | Skipped                      | Ubuntu and Windows |
| Application build and Jest | Skipped                      | Ubuntu             |

The application job waits for corpus storage, builds with the normal formatting and lint checks, runs Jest, and checks the production bundle budgets.
The required `WebVOWL application` status accepts skipped application and Python jobs when scope selection explicitly chooses the documentation path.
Failures, cancellations, and unexpected skips fail the gate.
`Dependency review` reports that analysis is inapplicable on the documentation path.

## Check Markdown

| Task                                | Command                                                               |
| ----------------------------------- | --------------------------------------------------------------------- |
| Check all authored Markdown         | `npm run check:docs`                                                  |
| Inspect selected and excluded paths | `npm exec -- markdown-quality inspect --root . --json`                |
| Check one path and emit JSON        | `npm run --silent check:docs -- --json -- README.md`                  |
| Preview formatting for one path     | `npm exec -- markdown-quality format --dry-run --root . -- README.md` |
| Write formatting for one path       | `npm run format:docs -- -- README.md`                                 |

The [root manifest](../package.json) declares the Markdown Quality minimum.
The [npm lockfile](../package-lock.json) selects the exact version and matching optional native packages, together with ESLint, ESLint Markdown, and their transitive dependencies.
The Linux job installs the root lock with `npm ci --include=dev --ignore-scripts`, runs `check:docs`, then runs `test:markdown`.
The scope probe checks that maintained paths are selected and tracked preserved records are explicitly excluded.

The checker uses `authored-gfm@2` defaults for formatting, GFM diagnostics, and local link and fragment checks.
[The Markdown policy](../.markdown-quality.json) uses schema 3 to exclude preserved reference material and historical evidence.
Git and Prettier ignore files govern their own tools.
For a result covering the whole authored scope, run `npm run check:docs`.

The write script already supplies `--write`.
Use the direct `--dry-run` command to preview.
From outside the checkout, run `npm --prefix <absolute-repository-root> run check:docs`.

## Check JSON and corpus storage

| Task                                  | Command                         |
| ------------------------------------- | ------------------------------- |
| Check the complete owned JSON scope   | `npm run check:json`            |
| Stream version-5 NDJSON events        | `npm run --silent inspect:json` |
| Run the focused WebVOWL policy probes | `npm run test:json`             |
| Verify corpus bytes and locators      | `npm run check:corpus-storage`  |

The JSON job runs on the policy-selected Ubuntu runner and Windows 2025.
It runs the focused probes, builds with `npm run build:bundle`, then invokes [the post-build verifier](../util/verifyGeneratedRepositoryJson.mjs).
Run those steps from the repository root to reproduce the JSON job locally.

```sh
npm run test:json
npm run build:bundle
node util/verifyGeneratedRepositoryJson.mjs
```

The verifier uses one JSON Quality session to check owned physical files and bundled JSON, require the generated data and Vite asset manifest under `deploy/`, and confirm that the check observes each bundled JSON path in the storage inventory exactly once.
A successful run requires a complete repository result.
The focused probes cover presentation ownership, scoped NFC exemptions, and the missing or duplicate path checks.

The independent [corpus storage check](../packages/vowl/conformance/STORAGE.md) verifies bundle and member hashes, JSON locators, and the absence of obsolete loose copies.
It also covers stored N-Quads.
This job runs even when CI reuses a verified PR receipt.

### Inspect policy and repair eligible files

The [npm lockfile](../package-lock.json) selects the JSON Quality version and its matching native package for each CI platform.
The [schema-4 policy](../.json-quality.json) uses `allowSourceRewrites` for write protection, `excludeUntrackedSources` for external installations and named local state, and `nfcExemptStringValues` for exact string exemptions.
Tracked files remain in scope, including `.mcp.json`.
Owned generated files are checked when present.
`npm run check:json -- --require-generated` also requires the generated outputs.

Expected-negative fixtures retain their byte identities and exact diagnostics.
Canonical JSON follows its producer's compact presentation, while protected bundles, archives, evidence, deployment outputs, and npm locks are repaired through their owners.
The two narrowly exempted NFC fixtures retain six exact strings, including five values scoped to one identified JSONL record.

`npm run format:json:check` runs the same complete read-only check as `npm run check:json`.
`npm run format:json` and `npm run normalize:json` pass `--write`.
Put literal paths after `-- --`, and supply at least one writable path for normalization.
Use `npm run check:json -- --max-source-bytes 67108864` to select a per-source admission ceiling for a check.
`--no-capacity-limits` removes admission ceilings for that invocation.
Runtime controls such as the configured check deadline still apply.

The [repository adapter](../util/runRepositoryJsonQuality.mjs) exposes `openRepositoryJsonSession()` for programmatic checks.
Consume `session.check()` through `execution-terminal` and close the session in `finally`.
Use `openJsonSourceSession()` for supplied bytes under an explicit source contract.
`formatJsonSource(text)` and `normalizeJsonSource(text)` return text for finite in-memory transformations.

The shared ESLint rule rejects raw `JSON.stringify` as a semantic identity key.
Ordered scalar tuples, exact byte contracts, and digest preimages require an attached `json-identity-contract` declaration with an owner and reason.

## Check Python tooling

The Ubuntu and Windows jobs use the SHA-pinned `actions/setup-python` v7.1.0 action with [.python-version](../.python-version).
Each job creates `.venv`, installs the [hash-locked requirements](../requirements.lock.txt), and runs `npm run check:python`.
Read that lock for the selected Ruff, Click, and pip versions.
The check runs Ruff formatting and lint checks, then the Python setup tests.

## Reuse evidence after merge

A merge to `main` can reuse an immutable, successful PR receipt from the same repository when the tested tree, parents, workflow, check scope, and hosted identity match.
The verifier requires the complete successful PR job inventory, including JSON quality on both platforms.

With verified reuse, the application, Python, Markdown, and JSON jobs skip execution on the merge.
The required gate checks the retained evidence and expected skips.
Missing, invalid, or expired evidence triggers fresh checks.

The reuse result records the originating PR run and attempt, tested commit, receipt artifact ID, and GitHub-reported receipt artifact digest.
That digest identifies the retained CI evidence artifact.
The [release ZIP](../README.md#create-a-production-zip) has its own verification.
Packaging stages the verified production files and independently checks the ZIP member paths and decompressed bytes before publishing the archive locally.

## Verify the WebVOWL mirror

For an authorized release that includes a new build, `npm run deploy` runs `predeploy`, which invokes `npm run build`, before the Python wrapper.
Use a clean source commit or, for an intended working-tree rebuild, supply the exact approved `WEBVOWL_APPROVED_SOURCE_SHA256` to that command for its build step.
Follow the [command-local approval pattern](../README.md#package-an-approved-working-tree).

To deploy an already verified build with authorization, invoke [`util/upload_to_s3.py`](../util/upload_to_s3.py) directly with the prepared deployment Python interpreter.
The wrapper checks the on-disk build against the current source inputs and stages its public files for the `s3://haddenindustries-com-static-assets/webvowl/` mirror, including deletion of remote-only keys in that prefix.
It checks the current S3 key set, object bytes and origin serving metadata before reporting success.
The sibling uploader's assessed script and runtime files establish compatibility across unrelated sibling commits.

For a release that delivers both a ZIP and the mirror, retain the original `deploy/.vite/webvowl-production-release.json` with the verified ZIP and its digest.
Compare the original receipt with the deployment candidate's receipt before deploying.
Match the source identity (`sourceRevision` plus `sourceInputSha256` when present), compiler input digest (`compilerInputSha256`) and asset manifest digest (`manifestSha256`).
If this requires a rebuild, qualify and compare it before invoking the direct wrapper.
Retain the deployment output and match its reported source, compiler input and manifest identities to those recorded for the ZIP.

### Recover an interrupted deployment

When the helper supplies a usable outcome, the wrapper reports the acknowledgment counts and shows up to four uploaded keys and four deleted keys.
The CloudFront outcome covers changes observed in that invocation.
A retry can see successfully changed S3 keys as current and leave viewer cache entries from an earlier interrupted invalidation in place.
Use paths with complete acknowledgment evidence for a separately authorized viewer invalidation.
When complete prior effects are unavailable, record viewer convergence as unverified.
Read back the actual target membership, bytes and serving headers, then use the [authorized recovery or forward-fix procedure](plans/2026-11-29-webvowl-defensive-audit-remediation-implementation-plan.md#integration-proof-and-release).
Verify public viewer responses separately before accepting the release.

## Read the CodeQL result

[The CodeQL workflow](../.github/workflows/codeql.yml) uses the catalog's CodeQL action pin for both initialization and analysis.
It uses the same scope classification, and scheduled and manual runs analyze GitHub Actions, JavaScript and TypeScript, and Python.

The required `CodeQL gate` accepts a documentation-only skip.
For analysis runs, it requires successful jobs and waits for uploaded results to finish processing.
On pull requests it also checks the external security verdict for the current head commit.
Missing results, blocking alerts, failed analyses, and API errors fail the gate.

## Locate historical source and hosted controls

The [archived VOWL 2 specification](owlapi-js/conformance/upstream/vowl-2/index.html) and [legacy Travis configuration](../.travis.yml) are retained in the source tree.
The public release payload comes from the verified production build inputs, whose asset rules are in the [Vite configuration](../vite.config.mjs).
Check hosting, Travis activation, branch protection, credentials, and current security results through the accounts and runs that own them.
Dated [CodeQL evidence](evaluations/2026-09-11-security-baseline.md) applies to the revision and setup recorded there.
