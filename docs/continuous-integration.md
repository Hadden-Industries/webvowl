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
It runs the focused probes, builds with `npm run build:local`, and copies the hash-verified Vite-owned bytes into a private, unsigned fixture.
One [post-build verifier](../util/verifyGeneratedRepositoryJson.mjs) invocation checks the Vite output and the fixture's private release manifest.
The fixture exercises the sealed layout's JSON contract and carries no release evidence or publication authority.
Run those steps from the repository root to reproduce the JSON job locally.

```sh
npm run test:json
npm run build:local
scratch="$(mktemp -d)"
fixture="$scratch/webvowl-ci-release-fixture"
node util/createGeneratedJsonCiFixture.mjs deploy deploy/.vite/webvowl-generated-assets.json "$fixture"
node util/verifyGeneratedRepositoryJson.mjs \
  --public-root deploy --vite-manifest deploy/.vite/webvowl-generated-assets.json \
  --release-public-root "$fixture/dist" --release-manifest "$fixture/release-manifest.json"
```

The verifier checks the generated JSON in both layouts before one repository and corpus session.
That session checks owned physical files and confirms that it observes each bundled JSON path in the storage inventory exactly once.
A successful run requires a complete repository result.
The focused probes cover the effective resource limits, presentation ownership, scoped NFC exemptions, and the missing or duplicate path checks.

The [JSON Quality policy](../.json-quality.json) allows up to 2 GiB of managed memory for a repository check and sets a five-minute deadline.
The current corpus and its index used about 1.72 GiB of managed memory on Windows.
Keeping them in memory avoids repeated temporary file reads and writes during the scan.
Allow additional memory for Node.js and other process overhead.

The independent [corpus storage check](../packages/vowl/conformance/STORAGE.md) verifies bundle and member hashes, JSON locators, and the absence of obsolete loose copies.
It also covers stored N-Quads.
This job runs even when CI reuses a verified PR receipt.

### Inspect policy and repair eligible files

The [npm lockfile](../package-lock.json) selects the JSON Quality version and its matching native package for each CI platform.
The [schema-4 policy](../.json-quality.json) uses `allowSourceRewrites` for write protection, `excludeUntrackedSources` for external installations and named local state, and `nfcExemptStringValues` for exact string exemptions.
Tracked files remain in scope, including `.mcp.json`.
Owned generated files are checked when present.
Use the explicit post-build verifier above to require generated outputs.

Expected-negative fixtures retain their byte identities and exact diagnostics.
Canonical JSON follows its producer's compact presentation, while protected bundles, archives, evidence, deployment outputs, and npm locks are repaired through their owners.
The two narrowly exempted NFC fixtures retain six exact strings, including five values scoped to one identified JSONL record.

`npm run check:json` runs the complete read-only repository check.
`npm run format:json` and `npm run normalize:json` pass `--write --all`.
Put literal paths after `-- --`, or invoke `npx json-quality` directly for named file repairs.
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
The [release ZIP](../README.md#build-and-package-a-release) has its own verification.
Packaging stages the verified production files and independently checks the ZIP member paths and decompressed bytes before publishing the archive locally.

## Verify the WebVOWL mirror

Run the shared publisher from the prepared Amazon AWS checkout with the authorized WebVOWL site registration and publication settings.
Pass the finished candidate and the digests from its trusted build result.
The publisher independently admits the release and applies the registered WebVOWL mirror policy.
For a registered SSH builder, use the authorized publish command with the independent signer list.

```sh
python -m static_site_publication publish \
  --candidate "<candidate-root>" --site-registration "<webvowl-registration>" \
  --builder-id "<registered-builder-id>" --ssh-keygen "<ssh-keygen-path>" \
  --allowed-signers "<verified-signers-file>" --verification-scratch "<private-scratch>" \
  --expect-manifest "<manifest-sha256>" --expect-evidence "<evidence-sha256>" \
  --environment "<registered-environment>" --aws-profile "<approved-profile>" \
  --aws-principal-arn "<approved-principal-arn>" --state-directory "<private-state>" \
  --expect-before "<approved-predecessor-sha256>"
```

Use `python -m static_site_publication publish --help` for the GitHub verifier, current-origin confirmation, and other authorized publication settings.
The shared publisher owns preview, backup, rollback and recovery commands.
Keep its publication evidence with the ZIP receipt and verify the serving responses through the authorized publication process.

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
