# WebVOWL release source and supplier custody amendment

The owner approved this follow-up on 30 November 2026. It extends the [29 November remediation plan](2026-11-29-webvowl-defensive-audit-remediation-implementation-plan.md) for the two release findings below. Implementation and final review evidence are pending.

## Evidence and authority

Sealed Codex Security Diff scan `eac7d44d-52d8-4a24-9591-d85fec505dad` reviewed `6b639c21bd3d65544472959a6c4c97410ed939d9..5b47b1a47d19465349bacbe38ea1b4de45f183fc`. Its source-only validation recorded two medium findings and deferred the provider redirect candidate.

| Sealed finding | Affected release check |
| --- | --- |
| Medium 1. Production receipts do not bind the module bytes Vite consumed. | The producer checks source identity around the build. Its static-copy read checks cover a different consumer from the app and worker compilers. [Build ownership](../../util/generatedAssetCleanup.mjs) · [Vite entry and workers](../../vite.config.mjs) |
| Medium 2. Deployment executes the sibling uploader from a mutable path after verification. | The wrapper checks the assessed supplier files and launches the uploader from the original sibling checkout. [Deployment wrapper](../../util/upload_to_s3.py) |

The sole configuration edit authorized here is changing `package.json` `scripts.build:bundle` from `vite build` to `node util/buildProduction.mjs`. The owner also authorized a final ephemeral, read-only Codex Security review of the resulting signed fixes. The original D1 verified public payload and D2 exact `webvowl/` mirror decisions govern both slices. The deferred redirect remains with the provider contract owner under the existing approved data policy. [Package scripts](../../package.json) · [Original decisions](2026-11-29-webvowl-defensive-audit-remediation-implementation-plan.md#decisions-and-requirement-traceability)

## Verified inputs for the production compiler

**SLICE-010 · REQ/AC/QA-010 · DEC-009.** Bind each qualified production receipt to private verified source bytes actually consumed by Vite. Capture the applicable clean commit or exactly approved working-tree measurement under the existing [source policy](../../util/releaseSource.mjs). Compile application, worker and workspace modules, including the linked `vowl` entry points, using that capture. Apply the same custody to build-owned inputs and static copies. Resolve workspace imports within the capture. Use the established locked toolchain and interpreter environment as trusted execution inputs.

This supersedes the original start and end source observations as proof of compiler provenance. Keep the current source applicability checks for the release sinks. Preserve ordinary uncertified local builds, both release source choices, generated-file ownership and shared ZIP and deployment staging. Keep the existing `npm run build`, `npm run build:bundle`, `npm run build:dev`, `npm run zip`, `npm run deploy` and direct deployment routes.

**Compiler oracle.** Use an isolated fixture with independently specified input bytes and distinguishable content in the application, a worker and a workspace module. For both release source choices, inspect the production outputs actually reachable through those entries and compare the verified manifest with independently reopened ZIP bytes. In a controlled build, vary working-copy fixture content after private capture and verify the bundle still uses the captured content. A capture that fails validation must produce no new qualified release receipt. Exercise ordinary uncertified local use as a compatibility check. [Release staging](../../util/releaseStaging.mjs) · [Independent ZIP verifier](../../util/verify_release_zip.py)

## Verified bytes for the supplier invocation

**SLICE-011 · REQ/AC/QA-011 · DEC-010.** Copy the assessed `scripts/upload_to_s3.py`, `scripts/_python_runtime.py` and `.python-version` into private deployment custody and verify the bytes in that snapshot against the existing supplier identities. Invoke the verified script through the prepared deployment interpreter and resolve its local runtime inputs from the same snapshot. Keep the supplier snapshot outside the staged mirror. Preserve the wrapper's existing target, deletion authority, invalidation and origin readback contract. [Deployment wrapper](../../util/upload_to_s3.py) · [Offline wrapper tests](../../util/test_upload_to_s3.py)

**Supplier oracle.** Use a disposable, harmless supplier fixture with independently known script and runtime bytes. Execute through the wrapper with an offline transport and compare the child’s actual inputs with those bytes and the separate staged member list. Vary the original fixture after private capture and verify the child still consumes the verified copy. A missing or mismatched supplier snapshot member must prevent child execution and remote effects. Use the existing offline mirror cases to confirm membership, headers and partial failure behavior.

## Qualification and recovery

Use the existing affected checks, real production build and ZIP verification, and offline deployment checks on the signed candidate. Retain the source revision, measurement where applicable, compiler input and output manifest identities, verified ZIP identity and supplier snapshot identity with the observed outcomes. Scope the authorized final security review to the signed fixes and the two custody findings. Keep hosted and release outcomes tied to their own evidence.

Retain private captures through their consumers and clean up task-owned paths after they settle. Preserve operator-owned files and the last verified archive on an unsuccessful attempt. Reconcile a separately authorized rollback to a verified complete prior build, or qualify an authorized forward fix when a matching prior build is unavailable. Compare the actual target with the selected build and verify viewer responses separately. Escalate any compiler or supplier input that requires broader trust or configuration authority before claiming a qualified release. [Release and recovery guide](../continuous-integration.md#verify-the-webvowl-mirror)
