# WebVOWL dependency removal implementation plan

**Discovery ready for SLICE-001 · Design confirmed 13 December 2026 · Handoff revised 15 December 2026**

Start with one drawing dependency in a real installation.
Show that the same check catches an unwanted package and accepts a legitimate historical reference.
Carry the graph through an interaction and a download before extending the checks to the other targets.
The supplier work can then proceed independently of the drawing changes.

- **Technical readiness.**
  The [slice entry conditions](#slice-entry-conditions) identify what each result unlocks.
  The newest local OwlAPI revision differs from the remote branch.
  Its mapping behavior and clean acquisition need separate trials.
  Neither blocks the drawing experiment.
- **Document quality.**
  WebVOWL excludes `docs/plans/**` from its Markdown job.
  Use the [single-file procedure](#checking-this-plan) for this revision.
  The accompanying handoff records the result against the final bytes.
- **Authority.**
  The owner confirmed the design.
  This R2 proposal still needs an accepted execution baseline and authority for the selected work.
  Implementation, configuration, publication, Git and deployment all need separate authority.
- **Delivery evidence.**
  No removal slice has run.
  The [baseline](#authority-and-starting-facts) and projections describe inputs.
  The [verification checks](#focused-checks) and [recovery rehearsal](#9-integration-recovery-and-release) describe evidence still due.
  No receiver has accepted a candidate.

Use the [target ledger](#target-ledger) to scope a delivery, the [decision record](#owner-decision-tree) to resolve trade-offs and the [consumer checks](#what-can-fool-the-verifier) to decide whether a change worked.

## 1. Decision summary

**Selected direction.**
Remove 22 drawing-related packages and five XML and language packages from every active WebVOWL consumer.
Separately retire the modern `d3` aggregate while preserving the original v3 force oracle.
Keep ontology interpretation, figure export and supported input limits stable.
A clean development installation must verify the result without the retired packages.

| Delivery                  | Proposed boundary                                                                                                                                                                                                   | First observable result                                                                                                                | Condition for completion                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| A · drawing and tooling   | Remove 22 package identities completely and stop installing the modern `d3` aggregate. Keep the 3.5.17 reference test and used D3 modules.                                                                          | Load, drag, recolor and export a real graph in both builds. A fresh checkout can still run the force benchmark.                        | All A1 and A2 targets absent and aggregate exit verified separately. Independent of a new OwlAPI release.                              |
| B · XML and language tags | Retire `rdfxml-streaming-parser`, `@rubensworks/saxes`, `xmlchars`, `bcp-47` and `@xmldom/xmldom` using the latest OwlAPI source and its first-party approach.                                                      | Open and export real ontologies through the pinned package, preserving catalog decisions, independent language tests and SVG behavior. | All five names absent across active WebVOWL consumers. The Git commit must be fetchable and qualified. npm publication is unnecessary. |
| Outside this batch        | Retain the graph engine, the remaining D3 modules, RFC 3987 handling, schema validation, JSON-LD and Turtle diagnostics, RDF canonicalization, independent canonical JSON checks and browser compatibility support. | Existing capabilities and frozen evidence stay available.                                                                              | Reconsider only on the evidence in section 5.                                                                                          |

### Owner decision tree

| Decision          | Owner's reply                                                                                                                                                                                     | Effect on delivery                                                                                                                                                                                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1 · Q1, round 1  | “Yes, prioritize fewer installed packages”                                                                                                                                                        | Proceed with A even though the number of unique direct runtime names **rises from 8 to 17**. The production tree is projected to shrink from 89 to 62 package paths. Do not mask the direct dependency increase behind a private aggregate. AC-001 and AC-002 require the actual installed inventories and successful rendering under CHK-01–03. |
| D2 · Q2, round 1  | “Follow the approach owlapi used to remove these - we will update WebVOWL's to owlapi package code to the latest in the owlapi repo”                                                              | Include B. Freeze the latest qualified full source commit at the authorized integration point. Keep A independently deliverable. AC-003 and CHK-04 require the selected bytes to reach the worker. A local checkout or a newer version label alone fails this decision.                                                                          |
| D2a · Q3, round 2 | “We can re-use the code, but we can't ask owlapi to expose private readers unless the Java owlapi has methods to do so - the JS owlapi has a contract to fulfill (Java OWLAPI API compatability)” | No matching Java event-reader operation was found. WebVOWL owns the minimal XML adaptation, source provenance and drift checks. AC-003 and AC-005 require the unchanged public boundary and observed catalog decisions under CHK-04 and CHK-06.                                                                                                  |
| D2b · Q4, round 2 | “Yes, require a browser for affected DOM checks if necessary”                                                                                                                                     | Keep pure logic and catalog checks in Node. AC-006 and CHK-06–08 require the actual browser verdicts for migrated DOM cases. Missing coverage fails the affected delivery. No particular configuration edit or tool installation was approved.                                                                                                   |
| Q5, round 3       | “Yes, that captures the intended boundary”                                                                                                                                                        | This confirms D2 with D2a and D2b together. Check the same supplier identity on both paths in 004, 006 and 007. Proceed without waiting for npm publication. Keep the private reader out of OwlAPI's public API.                                                                                                                                 |

**Resolved by the task and method.**
Preserve behavior, frozen inputs and notices.
Development-only moves, hidden copies, private imports, skipped cases and reduced browser support all fail.
No compatibility shim is authorized.

**Decision review on 15 December.**
No owner choice is outstanding.
Q5 still covers the XML and browser boundary.
The [renderer checks](#first-interaction-after-upgrade) and [supplier comparison](#supplier-comparison) make D1 and D2 observable.
The [catalog diagnostics](#catalog-diagnostic-order) and [required CI result](#required-browser-result) preserve D2a and D2b.
Source drift, a failed fixture or a missing browser is an evidence problem with a defined next step.
Reopen a choice only if its consequences change.
Examples include losing supported inputs, broadening browser prerequisites or changing supplier strategy.
Preserve independent answers.
Present the affected behavior, alternatives and recommendation together.
Apply the response once to the decision, checks, affected slices and recovery before resuming them.
Silence or an interrupted round leaves that choice open.
Exact configuration and execution permissions remain separate.

## 2. Baseline, scope and meaning of “removed”

### Authority and starting facts

| Source                         | Inspected state and scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WebVOWL                        | `fix/ci` at signed `c9a430a4fd5536598a74bdf8bb241ff7d9275e76`. Root lock SHA-256 `de74a799ae04d5fe28c0a5bc67d5258ac0d16df2c30b0c7f4d96678cbefabbd2`. Existing changes to `skills-lock.json` and `tools/repository-skills.pyz` belong to other work.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Workspace and delivery         | [Application manifest](../../package.json), [VOWL manifest](../../packages/vowl/package.json), [root lock](../../package-lock.json), [Vite](../../vite.config.mjs), [separate static build package](../../packages/static-site-build/package.json) and [its lock](../../packages/static-site-build/package-lock.json). The latter bundles Ajv. `src/package.json` declares ESM only.                                                                                                                                                                                                                                                                                                                                                                                                  |
| HISEW                          | Revised against `../software-engineering-workflow/docs/plans/2026-12-14-hisew-implementation-plan-quality-and-owner-decisions.md` at `6e15fbcb842d297ce55ebee6504336f8673be440` and the sibling checkout at `d59099ee73e9c92c60a6726b6b9837340d06dbf7`. Use `skills/hadden-industries-plan-software-change/SKILL.md` and its implementation guidance, the adjacent routing, scenario, traceability, implementation and release skills, and `method/{risk-routes,engineering-principles,software-selection,architecture-and-performance,resource-governance,workflow-progression,verification-obligations,verification-procedures}.md`. This revision applies the method directly. A managed run must establish its actual installed capability, worktree and applicable declarations. |
| Installed supplier             | `owlapi` aliases `@hadden-industries/owlapi@>=0.1.0`. The lock and installed package resolve 0.1.0, also the [public npm latest](https://registry.npmjs.org/@hadden-industries%2fowlapi/latest) observed on 13 December. VOWL inherits `*` with root override `$owlapi`. The range can admit a future incompatible minor.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Supplier source on 15 December | The [13 December reference](https://github.com/Hadden-Industries/owlapi/commit/05c6670294a1553ee45acf4756d5e7f9e7e87f01) was `05c6670294a1553ee45acf4756d5e7f9e7e87f01`. The first signed local `../owlapi` snapshot on `oh-one-oh-plus` was `1a23671bd502b3f7d6c68aac7987423e4fed41d7`, labelled 0.2.0. GitHub listed `ae7ea1055fcaea2e1eb1e49573b131c5a797e2d6`, 11 commits behind that snapshot. The sibling advanced during review to signed `01b381ffa77419ed4d8cc1de92855cca984c2276` with test and plan changes only. A branch listing does not establish whether an exact object can be fetched or packaged. No observed revision is selected for cutover.                                                                                                                    |
| Baseline tests                 | The preceding change passed 2,154 application and renderer tests, 205 cache and integration checks and the production budgets. The working checkout had failures in `corpusProvenance.test.js` and `owlCorpus.test.js`. A separate clean installation passed 8,215 VOWL tests with the original pinned corpus. These observations confer no pass on this plan. See the prior local evidence in `.sdlc/tmp/json-removal-12aa075a/README.md` if retained.                                                                                                                                                                                                                                                                                                                               |

**Why requalify the supplier.**
The manifest and nine DEC-005 source inputs match across the historical and both local revisions.
Property selection and publication changed.
At `1a23671b` the sibling's `docs/plans/2026-12-13-preserve-role-publication.md` records six earlier findings and a separate runtime correction still to qualify.
They are historical observations, with no new pass or failure inferred here.
[WebVOWL's loader](../../packages/vowl/src/owl/loading.js) falls back to `preserve` when the caller omits `parsingMode`.
The [interactive strategy](../../packages/vowl/src/owlMappingStrategy.js) selects `heuristic` → `compatible` by default and `unambiguous` → `preserve` explicitly.
The [first public comparison](#supplier-comparison) is therefore part of 004.
Recheck `package.json`, `CHANGELOG.md`, `NOTICE`, `docs/provenance/third-party-material.json`, `docs/compatibility/ontology-resource-limits.json` and `internal/parsing/jsonld/provider/build-manifest.json` at the actual selection.

**Counting rule.**
Count unique declared names across the two runtime manifests separately from lock paths.
For paths, follow resolved dependency, peer and optional edges from each root.
Account for nested installs and aliases.
The inspected lock has 89 production and 663 total external `node_modules/` paths.
Include platform alternatives and exclude the root and workspace link.
These counts describe the lock, not the contents of every host.
Measure fresh installations on the supported hosts and emitted bytes separately.

**Whole removal requires all four conditions** for every target identity and version.
Track the modern aggregate separately because verification still executes the independent v3 reference.

1. Inspect the root, VOWL and separate build-tool manifests and locks.
   Require zero active declarations, aliases, overrides, patches, peers, optional edges or tool registrations.
   Follow every reachable dependency.
   Inspect generated dependencies and actual clean installs for development, production and workflow tools.
   Report bundled dependencies and platform-specific copies.
2. Rule out live imports, globals, test providers, dynamic loaders, generators, benchmark fetches and CI installs.
   An independent evidence file may name its historic producer.
   The normal check must run without downloading or executing that producer.
3. Rule out renamed, copied and vendor-embedded implementations.
   Inspect packed code, browser entries, workers, lazy chunks, static assets and the active served tree.
   Inspect supplier provenance and bundler module ownership in addition to strings and npm output.
   Missing evidence is an open result.
4. Supported outcomes, tests, independent expectations, rights and recovery all survive.
   Preserve immutable historical evidence, including the [archived D3 v3 asset](../owlapi-js/conformance/upstream/vowl-2/data/d3.v3.min.js), outside active delivery.
   Preserve attribution for the [adapted v3 force implementation](../../src/webvowl/js/runtime/legacyForceSimulation.js).
   A retires the npm aggregate and unused modules.
   It makes no claim that WebVOWL has eliminated D3 authorship or all D3 functionality.

The scope is this repository's current consumers and distributed supplier payloads.
Exclude the sibling's private development tree, npm download cache, Git history and immutable historical releases.
If a supposedly historical asset is executable in current verification or served by the site, classify it as active.
Never delete an archive to improve the count.

### Target ledger

| Set                    | Identities or separate aggregate exit                                                                                                                                                                           | Why these names                                                                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1 (16)                | `d3-axis`, `d3-brush`, `d3-chord`, `d3-contour`, `d3-delaunay`, `d3-dsv`, `d3-fetch`, `d3-geo`, `d3-path`, `d3-polygon`, `d3-random`, `d3-scale-chromatic`, `d3-shape`, `delaunator`, `robust-predicates`, `rw` | Aggregate import and unused branches. First migrate consumers with `d3-scale` still present to isolate any change in color behavior.                                            |
| Aggregate exit with A1 | No npm `d3` dependency, alias, external loader or bundled copy of the modern aggregate.                                                                                                                         | Preserve the unmodified test-only 3.5.17 distribution and adapted v3 force code. Do not count this as a whole removal.                                                          |
| A2 (6)                 | `d3-scale`, `d3-array`, `d3-format`, `d3-time`, `d3-time-format`, `internmap`                                                                                                                                   | One two-stop color scale in [colorExternalsSwitch.js](../../src/webvowl/js/runtime/colorExternalsSwitch.js) keeps this branch reachable. The module usage spans multiple lines. |
| B1 (3)                 | `rdfxml-streaming-parser`, `@rubensworks/saxes`, `xmlchars`                                                                                                                                                     | Installed OwlAPI 0.1.0 supplies the chain 3.3.0 → 6.0.1 → 2.2.0. Verify absence through the selected Git package.                                                               |
| B2 (1)                 | `bcp-47`                                                                                                                                                                                                        | Both the patched runtime edge through OwlAPI and the direct VOWL test comparator must disappear.                                                                                |
| B3 (1)                 | `@xmldom/xmldom`                                                                                                                                                                                                | The application owns the catalog parser and eight test files use its DOM. OwlAPI 0.1.0 also requires it. All three uses must close together.                                    |

**Projection only.**
The root lock has one path for each of the 27 targets.
The separate static-builder lock has none.
D3's 38 paths become 16 production and 18 full paths with the scale.
Without it, expect 10 production and 12 full paths.
Another consumer retains `safer-buffer`.
The estimated root totals after A1 are 68 production and 644 full, after A2 62 and 638.
`commander` and `iconv-lite` have other installations.
`d3-force` and `d3-quadtree` remain in development.
Count none of those four as whole removals.
With other edges fixed, a supplier with no runtime npm edges would remove 23 more production paths.
This is a scenario, not a published release result.
Recompute from the generated lock and report deltas by identity, not just totals.
The arithmetic for A2 is 89 − (38 − 10 − 1) = 62 and 663 − (38 − 12 − 1) = 638.
The shared path is subtracted only once.
If a target is retained by a newly discovered parent, report it as retained even if the total falls.

## 3. Motivation and control decision

**MOT-001 · Maintainers.**
The previous commit reduced distinct direct runtime names from 11 to 8.
Production still receives the language parser through OwlAPI and a second canonicalizer through JSON-LD.
The owner's request for whole removal rules out reporting a manifest-only change as success.
High confidence from manifests, the lock and installed modules.
**OUT-001** is a verifiably smaller set of packages needed to build, test and run WebVOWL.

**MOT-002 · Readers and publishers.**
A smaller installation is useful only if ontology meaning, colors, document access, layout and exports survive.
High confidence in the contracts below.
The feasibility of every replacement remains a hypothesis.
**OUT-002** preserves displayed graphs, retained sources, cache decisions and downloads, including rejection paths.

**MOT-003 · Operators and independent verifiers.**
Less upstream code is useful only if future maintainers can still detect regressions and recover the same site.
Browser provisioning and maintaining independent fixtures have costs.
**OUT-003** is a repeatable, reversible change using normal checks.
Rule out hidden installation, a second production implementation or weaker evidence.
The decision owner interprets all three outcomes at this revision.
Assess them again at integration and release.

### HISEW route

| Control                    | Proposed disposition and basis                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Risk class                 | **R2** for the planned product change. Cross-system supplier behavior, untrusted ontology and catalog parsing, application availability, privacy and published artifacts are material. No evidence of R3 obligations here. Re-route if a controlled assurance or critical deployment obligation emerges.                                                                                                              |
| Decision owner             | WebVOWL owner Maksym Shostak. The appointed WebVOWL maintainer owns integration, comparison and rollback coordination. The OwlAPI release owner owns its package. Neither owner can assume the other's permissions.                                                                                                                                                                                                   |
| Reasoning                  | A missing transition is likely to surface on interaction. A changed base IRI, silently skipped negative fixture or missing attribution is harder to detect and may propagate through exports or a release. Treat the latter as high consequence even if the build passes.                                                                                                                                             |
| Potential blast radius     | Local files and remote imports, workers, cache consumers, editing and export, development and CI installs, the separate static builder and all users served the affected site.                                                                                                                                                                                                                                        |
| Reversibility              | An unshipped slice can be withheld. A deployed candidate needs a complete qualified predecessor, its assets, policy compatibility and an authorized deployment path. An erroneous exported file cannot be recalled by a site rollback.                                                                                                                                                                                |
| Principal unknowns         | Closure of the exact set, browser fixture cost, XML parser agreement, source reachability and supplier fit, rights and current corpus integrity. Each has a discriminating check below.                                                                                                                                                                                                                               |
| Required artifacts         | Accepted exact R2 baseline and scope selection, source and supplier identities, changed contract evidence, independent results and dispositions, tested recovery and a release decision. Reuse the task and native records.                                                                                                                                                                                           |
| Required specialist lenses | Independent verification of graph/interaction behavior, XML and ontology interpretation, packaging/provenance and affected input boundaries. Use a qualified rights owner for disputed obligations. Select people by competence and independence, not one reviewer per label.                                                                                                                                         |
| Required verification      | Section 6 defines quality outcomes, section 7 maps slices to focused checks, section 8 defines final evidence. No approval or test result is inferred from this plan.                                                                                                                                                                                                                                                 |
| Required human approvals   | Accept the scoped baseline before execution. [Repository instructions](../../AGENTS.md) require prior exact approval for configuration edits, branches or worktrees, and separate authorization for development commits and pushing. Prior message pre-approval covers detailed wording. Deployment, external disclosure, supplier changes and persistent environment changes require their own applicable authority. |
| Maximum sensible autonomy  | Current work ends with the checked plan and decision review. Once implementation is authorized, proceed within accepted scope on reversible work, stop at actual permission or evidence boundaries, and continue unaffected work.                                                                                                                                                                                     |
| Next lifecycle step        | On separate implementation authorization, recheck the selected sources and record the accepted revision and digest, integrator and independent verifier, and literal path and check mapping for the chosen execution route. Start with SLICE-001.                                                                                                                                                                     |

### Operating constraints

- **Authority.**
  Apply the current [repository rules](../../AGENTS.md) and global instructions at execution.
  Before writing configuration, identify the exact file and setting, pipeline effect, minimum change and rollback.
  Include temporary configuration where applicable.
  No blanket permission flows from the last dependency change.
  Use command-local environment settings.
  Inspect installers, hooks, scripts and tests for persistent effects.
  Preserve unrelated work and staging.
- **Method.**
  For managed work, inspect applicability, owners, installed capabilities, evidence destinations and project runtimes.
  Record the sensitive scope for dependency, input/parsing and availability changes.
  Bind exact requirements and literal paths to native check identities before dispatch.
  Plan labels here are local, not engine IDs.
  Use `verify-change-execution --list-only` on the applicable installed route.
  Unknown selectors require a supported wider run or an outstanding obligation, never invented receipts.
- **Checkpoints.**
  Subject to commit authority, default to a plan-only checkpoint before code.
  Bind focused evidence for each slice to its signed inputs.
  Use the installed `committing-to-git` skill's `commit create` and verify the parent, scope, bytes and signature.
  Reconcile a lost result before replay.
  Preserve index and worktree on a blocker.
  Observe the selected review cadence, independent R2 verification and cumulative handoff after final input writers.
  No implicit publication.
- **Assurance.**
  For new behavior, first show a failing consumer test.
  Implement the minimum fix, refactor on green and rerun affected checks.
  Use preservation for supported behavior with an independent oracle and sensitivity control.
  Characterization resolves unknowns without silently making current output normative.
  Use native artifact evidence for generated files and packaging.
  SEC-01 calls for a scoped native security assessment of the frozen target during authorized implementation.
  Record provider, revision, inputs, coverage, proof gaps, triage and verification separately.
  Unavailable evidence stays a gap.
  No external review or scan is authorized here.

## 4. Requirements and acceptance

| Requirement and outcome                                                    | Acceptance criterion and rejection boundary                                                                                                                                                                                                                                                 | Decisions        | Quality and proof             |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | ----------------------------- |
| REQ-001 · OUT-001, OUT-003 · Remove the selected identities wholly         | AC-001 · Zero occurrences in each active population in section 2. Detect a test-only edge, an alias, a lazy worker copy and an embedded implementation in negative controls. Historical prose alone must not trigger failure.                                                               | DEC-001, DEC-006 | QA-001 · CHK-01, 08, 09       |
| REQ-002 · OUT-002 · Preserve renderer and development flows                | AC-002 · Same IDs, positions, force lifecycle, transitions, gestures, label visibility, palette, edit state and export semantics under the existing geometry and numeric contracts. Supported benchmarks and regeneration still operate without the aggregate.                              | DEC-002          | QA-002, 003 · CHK-02, 03      |
| REQ-003 · OUT-001, OUT-002 · Retire the RDF/XML chain through the supplier | AC-003 · One approved installed public OwlAPI identity. Demonstrate the absence of all B1 targets. No new OwlAPI public surface or change to Java compatibility. Preserve successful loads, refusals, metadata, source bytes, diagnostics and error distinctions through the actual worker. | DEC-003          | QA-004, 007 · CHK-04, 07      |
| REQ-004 · OUT-001, OUT-002 · Retire both uses of BCP 47                    | AC-004 · No resolver edge, test import or active patch remains. The replacement evidence independently distinguishes valid spelling, case, duplicate and malformed tags at the VOWL and OWL boundaries.                                                                                     | DEC-004          | QA-005 · CHK-05               |
| REQ-005 · OUT-002, OUT-003 · Preserve catalog acquisition                  | AC-005 · A first-party catalog reader independent of private OwlAPI imports. Identical allowed mappings and binding verification, network request order and refusals. No new request, fallback, lost cancellation, externally visible partial mapping or silent limit change.               | DEC-005          | QA-006, 007 · CHK-06, 07      |
| REQ-006 · OUT-001, OUT-003 · Preserve real DOM proof                       | AC-006 · All eight consumers have attributable executable successors. Prove real SVG behavior and XML serialization, including failures, with mandatory browser coverage where needed and no replacement DOM dependency.                                                                    | DEC-005          | QA-002, 006 · CHK-02, 06      |
| REQ-007 · OUT-002, OUT-003 · Ship and recover a coherent site              | AC-007 · Current checks, required independent evidence, notices, both generated layouts, budgets, candidate identity and recovery rehearsal agree. Old or mixed artifacts and unverified suppliers cannot pass.                                                                             | DEC-001, DEC-006 | QA-001, 007, 008 · CHK-08, 09 |

Scope changes require explicit disposition of the affected requirements and their evidence.
Never relabel an unimplemented criterion as a pass.

## 5. Design and software selection

The following decisions are the proposed engineering contracts under the confirmed direction.
The 13 December 2026 search covered owning code, neighboring callers, sibling release metadata and npm.
It also covered the linked maintainer and standards material.
Registry `latest` records are observations on that date.
Verify stable or applicable LTS status, withdrawals, integrity, platform and licence terms at selection.
Recheck before incorporation.
Use the existing lock for the comparison baseline.
An upgrade is a separate measured input.

### DEC-001 · Count by identity and consumer

Use the existing lock, npm's [clean install](https://docs.npmjs.com/cli/v12/commands/npm-ci/), [dependency tree](https://docs.npmjs.com/cli/v12/commands/npm-ls/), [package inventory](https://docs.npmjs.com/cli/v12/commands/npm-sbom/) and [packlist](https://docs.npmjs.com/cli/v12/commands/npm-pack/) together with [the production bundle test](../../src/productionBundle.integration.test.js), [asset ownership](../../util/generatedAssetCleanup.mjs) and the [static build contract](../../packages/static-site-build/README.md).
Resolve each name to its actual package and payload, including aliased and nested copies.
Record an explicit disposition for every incoming edge.
A lock entry alone cannot identify code in a bundled provider.
A browser trace alone cannot identify a generator dependency.

Extend an existing boundary test for fast refusal of reintroduced targets.
Reuse emitted module metadata, ownership receipts, CI and package inventories for the remaining proof.
Add a narrow check only where a negative control escapes.
Inspect Vite module IDs in main, lazy and worker graphs before minification.
Bind the results to emitted hashes, including copied assets.
A missing source inventory cannot be repaired with a minified substring search.
Keep this in the existing verification and delivery journey.
No second dependency-management service.

### DEC-002 · Retain public D3 modules, remove surplus supply

The [D3 module guidance](https://d3js.org/getting-started), [transitions](https://d3js.org/d3-transition/selecting), [zoom](https://d3js.org/d3-zoom), [linear scales](https://d3js.org/d3-scale/linear) and [HSL interpolation](https://d3js.org/d3-interpolate/color) cover the required operations.
Installed `d3@7.9.2/dist/d3.mjs` re-exports entire component packages.
Tree shaking already omits some code at build time.
It cannot remove those installations from a fresh dependency tree.

| Observed package versions, also current stable npm tags at inspection | Selected supported operation and consumer                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `d3-selection@3.0.1`, `d3-drag@3.0.1`, `d3-zoom@3.0.1`                | `select`, `selectAll`, `pointers`, `drag`, `dragEnable`, `zoom` and `zoomIdentity` in [renderedGraphInternals.js](../../src/webvowl/js/runtime/renderedGraphInternals.js). Preserve gesture and listener retirement.                                                                                                      |
| `d3-transition@3.0.2`, `d3-ease@3.0.2`, `d3-interpolate@3.0.2`        | Load the supported selection extension explicitly where needed. Retain `transition`, `interrupt`, `easeLinear`, `interpolateZoom` and `interpolateHsl`. The installed transition entry mutates the selection prototype and declares a selection peer. Exercise the same instance in development, tests and the built app. |
| `d3-color@3.1.1`, `d3-hierarchy@3.1.3`                                | `rgb`, `color`, `hierarchy` and `tree` for external colors, [drawing capture](../../src/webvowl/js/runtime/captureRenderedDrawing.js) and [first positions](../../src/webvowl/js/runtime/initialTreeLayout.js).                                                                                                           |
| `d3-dispatch@3.0.2`, `d3-timer@3.0.2`                                 | `dispatch` and `timer` in the existing legacy force adapter. Retain test control with `timerFlush`.                                                                                                                                                                                                                       |
| `d3-scale@4.0.3`                                                      | Transitional dependency in A1 only. A2 retains the HSL interpolator and supplies its input directly.                                                                                                                                                                                                                      |
| `d3-force@3.0.1` and its `d3-quadtree@3.0.2` dependency               | Development-only for force comparisons, label tests and example regeneration. Do not substitute modern force physics for the legacy runtime.                                                                                                                                                                              |

Removing the scale leaves one operation.
Map the ordered group index to the interpolator fraction.
For G groups there are no calls at zero, **0.5** for the sole group, and `i / (G − 1)` otherwise.
The installed `d3-scale/dist/d3-scale.mjs` implements the degenerate-domain midpoint.
Group by first-seen base IRI and retain deprecated-element precedence.
Preserve both color modes, disabled reset and byte-equivalent strings.
Reuse `interpolateHsl` once per applicable pass.
Reject hand-written color conversion, a D3 facade, implicit transitive imports, CDN globals and alternate simulation.

The [active force reference](../../test/fixtures/legacy-force/README.md) is a distinct constraint.
[legacyForceSimulation.test.js](../../src/webvowl/js/runtime/legacyForceSimulation.test.js) verifies and executes the original 3.5.17 distribution in a VM.
Retain that explicit test oracle and the v3-derived runtime with their notices.
The aggregate exit means no installed `d3` package and no modern aggregate loader, not removal of that test dependency.
Never count the reference as inert documentation.

**Rights.**
The inspected `node_modules/<name>/LICENSE` files include ISC grants and BSD-3-Clause terms for `d3-ease`.
Preserve Robert Penner's attribution.
Preserve applicable source and binary notices, disclaimer and non-endorsement terms, and the separate v3 licence.
Verify the actual payloads and notice delivery because Vite strips legal comments.
Existing licence evidence is input to review, not a new rights approval.

### DEC-003 · Consume the latest OwlAPI repository code as an immutable package

The installed 0.1.0 package retains every B target.
The local 0.2.0 candidate declares no runtime npm dependencies.
It contains adapted N3 and Hyperjump code and a bundled JSON-LD provider with `canonicalize` and `rdf-canonize`.
Replacing the npm edge does not establish the absence of that material.
The [consumer boundary](../../src/owlapiConsumerBoundary.architecture.test.js) enforces actual package contents, one lock identity, allowed imports and a WebVOWL-owned XML pin.
The installed artifact and accepted public API govern integration.
Keep the installed OwlAPI package as the only ontology implementation.
Forbid private imports, vendoring, sibling symlinks, forks, lost notices and a second production loader.
DEC-005 specifies a separate, restricted first-party catalog component.

Use [WebVOWL's Git adoption contract](../owlapi-git-adoption.md).
At integration identify the latest intended signed commit on the sibling's `oh-one-oh-plus` branch.
Record the full SHA and verify its relationship to the public source.
Form the root `dependencies.owlapi` value by appending that exact 40-character SHA to `git+https://github.com/Hadden-Industries/owlapi.git#`.
Present the resolved literal value for approval.
Freeze it across package, XML provenance and qualification.
Compare the selected revision with the intended branch again at the adoption decision.
If it advanced, classify the delta before replacing the selected SHA.
A change to the expected results can invalidate a pass even when the runtime bytes match.
Refresh the selection and exact permissions for a new coordinate, then renew the affected evidence.
Keep the original comparison inputs available.
Once adopted, treat later producer changes as a new update.
Never install from a moving ref, silently pick an older remote head or wait for npm 0.2.0.
Reassess the Git choice at a matching stable release.
No change to the sibling repository or its remote is authorized here.

A local pack of the exact committed producer can test behavior before the SHA is reachable.
It cannot establish clean remote installation.
Require an authorized upstream publication of the chosen Git commit if it is unavailable to a clean consumer.
Keep `.npmrc` at `allow-git=root`, the local import name `owlapi`, override `$owlapi` and VOWL selector `*`.
Run the repository's native lock generation and clean-install procedure with scripts disabled.
The current test checks a SHA-512 lock field even for Git and compares the resolved coordinate exactly.
It independently packs the source via npm's fetcher.
It compares installed relative paths and SHA-256 digests, excluding nested installs.
Investigate missing digests, rewritten transport URLs, divergent inventories or environment-dependent packing.
Each blocks adoption until resolved.
Never fabricate integrity or weaken the assertion to silence it.
A registry switch later requires separate equivalent-artifact and adoption evidence.

Trace the selected source through [worker operations](../../src/app/js/controller/canonicalVowlWorkerOperations.js), [OWL admission](../../packages/vowl/src/owl/compatibleLoading.js), [the closure loader](../../packages/vowl/src/owl/loading.js), [local base handling](../../packages/vowl/src/owl/localBase.js), model inspection, checkpoint recovery and export.
Use the public manager operation `loadOntologyGraphFromOntologyDocument` and its source and metadata contracts.
The changelog covers input encoding, RDF/XML blank identities, TriG graph names, relative bases and loader limits.
Compare those changes explicitly.
Reopen any acceptance difference before changing a fixture.
At the inspected revision the supplier's `docs/release/webvowl-consumer.json` references WebVOWL `4f1970e5` and corpus `c2220675`.
WebVOWL CI currently selects corpus `b3984ffbfe9b38cca7bd4570aeb3f5bc0fa6f20e`.
On 13 December the local sibling corpus checkout was at `d40367b7`, which does not establish the identity of its built files.
Qualify against the actual candidate and current CI inputs.

#### Supplier comparison

Use the A–F inputs and independent expected outcomes in the sibling's `docs/plans/2026-12-13-preserve-role-publication.md` at `01b381ffa77419ed4d8cc1de92855cca984c2276`.
Keep `1a23671bd502b3f7d6c68aac7987423e4fed41d7` as the earlier observation.
The later revision changes the expected evidence for F without changing the mapping runtime.
Reconcile subsequent decisions against the exact producer selected for qualification.
Retain the origin, hashes and permitted use of any transferred cases.
Do not make WebVOWL checks depend on a sibling checkout.
The supplier verifier owns the manager comparison.
The WebVOWL verifier owns the worker, retained source and actual application result.

1. Begin with full A, its order swap and A without the domain.
   Use the public manager in preserve mode with a fresh source for each text and seven-byte stream.
   Require all 20 expected axiom keys in both orders, including functional **object** property m.
   Retain the recorded profile collision on j.
   A data property m can give the same count.
   Removing the domain must keep the 19-axiom **data** case, including its range.
   Exercise the specified refusal on t with the added datatype anchor.
   No failed named root may remain registered.
   Repeat the valid case after refusal.
2. Expand to B–F, redundant evidence, reordered imports and withdrawals where the supplier contract defines them.
   Compare exact roles, keys, diagnostics and refusal subjects against the independently derived cases.
   For the two-owner F control, add only `m subPropertyOf t, t range j` or only `k subPropertyOf t, t range i`.
   In each variant the apparent third vote depends on the disputed use itself.
   Require `RDF_INCOMPATIBLE_PROPERTY_ROLES` at OWL discovery for each of three orders in both input forms.
   All twelve observations must distinguish the right failure stage.
   The earlier 16-axiom success and the failure in data-range validation are both wrong for these cases.
   Keep the distinct `m subPropertyOf t, t range i` case and the genuinely independent third-owner success.
   Record earlier divergences separately.
   Reproduce the distinction with the pinned supplier or retain the producer's attributable evidence.
   Do not modify the sibling as part of this work.
3. At WebVOWL's boundary use the [interactive mapping cases](../../packages/vowl/test/compatibleLoading.test.js).
   For the dual object and annotation property with a domain, omission and explicit `heuristic` return a model.
   `unambiguous` refuses it with `MAPPING_AMBIGUOUS`.
   Check each strategy through root, imports, worker and retained evidence.
   Inject a worker that drops the strategy on imports and require detection.
   Use the same valid input with and without an explicit default as the permitted pair.
4. For identical input and options compare public term roles, source hashes and canonical output in the worker.
   For reordered sources compare semantic invariants and retain each source's own bytes and diagnostics.
   Distinct documents may have different bytes.
   An invalid preserve-mode example need not open in the UI.
   Keep supplier conformance separate from WebVOWL compatibility.
   For a changed supplier answer, reproduce the input through each reachable public strategy on both versions.
   A supplier decision alone cannot approve a changed WebVOWL load, refusal, diagnostic or export.
   Hold B1 on unexplained differences or a demonstrated change to a supported outcome.
   Bring only the concrete behavior change and affected examples to the owner if adoption would require it.
   Never change expected answers to follow a newer producer.

### DEC-004 · Retain independent language evidence without a live comparator

[typedValues.js](../../packages/vowl/src/typedValues.js) already calls [normalizeLanguageTag](../../packages/vowl/src/languageTag.js).
Reuse it for VOWL.
The [language tests](../../packages/vowl/test/scalars.test.js) still import the patched `bcp-47@3.0.0`.
Registry latest was 3.0.1.
An upgrade or moving the test to a helper that installs the package would retain the dependency.

Preserve the seed, examples, expected decisions and provenance for all 10,000 comparisons before removal.
Justify syntax, ASCII lowercasing and duplicate rules from the [canonical contract](../canonical-vowl/index.html).
Check [RFC 5646](https://www.rfc-editor.org/rfc/rfc5646.html) and its fixed grandfathered list independently.
Preserve distinct OWL and VOWL rules.
Registry preference and locale canonicalization are outside VOWL's operation.
[Intl.getCanonicalLocales](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/getCanonicalLocales) is a locale operation and would change accepted spellings.
No new parser is needed.
Retain source-independent tests for each rule and a compact replay of prior outcomes with explicit mismatch diagnosis.
The implementation under test must never write the answer key.

**Replay representation.**
Before uninstall, run the existing `referenceTag` over the unchanged `scalars.test.js` generator with seed 5646.
Bind the ordered input digest, count, generator revision, comparator and patch digests to the fixture.
The comparator returns either rejection or the ASCII-lowercased input.
One acceptance bit per ordinal therefore suffices for the prior decisions.
For example, pack ordinal 0 into bit 0 of byte 0, least significant bit first, for 1,250 bytes.
A reviewed equivalent representation may preserve the same observations.
Recompute the digest from the ordered UTF-8 JSON array of input strings, without extra whitespace.
Reject length, order or digest drift before replay.
Compare accepted strings against independently lowercased ASCII and rejected values against `undefined`.
Report the first failing ordinal, synthetic tag and expected and actual decisions.
Keep explicit standards examples separate so a shared historical error remains detectable.

### DEC-005 · Follow OwlAPI's first-party XML approach and preserve real DOM coverage

The enabled [cache configuration](../../src/ontology-loading/ontologyLoadingConfiguration.js) selects the provider catalog.
The [acquired contract](../../src/ontology-loading/contracts/contract-manifest.v1.json) is `1.0.0-draft.8`, marked `DRAFT_UNPUBLISHED`.
Preserve its identities and policy fingerprints.
The [catalog reader](../../src/ontology-loading/oasisXmlOntologyCatalog.js) owns a restricted OASIS profile.
The [acquisition owner](../../src/ontology-loading/cachedOntologySourceAcquisition.js) decides continuation, and [the client](../../src/ontology-loading/ontologyMaterializationClient.js) validates source, binding, evidence, exact byte length and digest.
A parsed mapping alone never authorizes reuse.

**Java compatibility is controlling.**
The sibling `docs/compatibility/java-api-surface.json` and `java-api-surface.md` pin Java OWLAPI 5.5.1 at `f760b3a4c107c6d5f90f856e5680c39b18af646f`.
Check that tag, not the newer local `version5` head.
[SAXParsers](https://javadoc.io/static/net.sourceforge.owlapi/owlapi-distribution/5.5.1/org/semanticweb/owlapi/util/SAXParsers.html) provides `initFactory()` and `initParserWithOWLAPIStandards(DeclHandler, String)`.
They return Java platform factory and parser objects.
The SAX parsing and callback methods belong to the Java platform.
`XMLUtils` does not expose a general reader.
Both utility classes are recorded as `NOT_STARTED` and `NOT_EXPOSED` in the JS registry.
Ontology parsers and ZIP catalog handling do not supply a general catalog event API.
There is no basis here to expose `XmlEventReader`, `readPreparedXml`, or another public JS reader.
Reopen this only for a matching Java method, compatible semantics and approved registry disposition.

**Selected reuse.**
Follow the sibling's [first-party XML plan](https://github.com/Hadden-Industries/owlapi/blob/05c6670294a1553ee45acf4756d5e7f9e7e87f01/docs/plans/2026-12-09-first-party-xml-parsing.md), especially its discovery, conformance, pre-allocation checks and retirement order.
From the exact verified producer commit, qualify a scoped source adaptation for WebVOWL's restricted catalog reader.
The proposed owner is `src/ontology-loading/`, with its existing `readOasisOntologyCatalog` boundary.
Use the same first-party parsing behavior in every supported host.
Avoid private imports, build-time scraping of `node_modules`, runtime downloads or new XML dependencies.
Keep OwlAPI's public API and governance unchanged.

**Source boundary and drift.**
Inspect the upstream `internal/parsing/xml/` modules `xmlEventReader.js`, `xmlChunkTokens.js`, `xmlDiagnostics.js`, `xmlDtdLexical.js`, `xmlNames.js` and `xmlTextBuffer.js`, plus `internal/utf8Length.js`.
Trace required error and namespace inputs to `io/errors.js` and `internal/rdfjs/vocabulary.js`.
Retain only needed first-party mechanics after provenance and rights review.
Record the producer SHA, paths, hashes, licence and attribution in the existing maintenance record.
Explain each local change there.
The WebVOWL maintainer owns local fixes.
Avoid a clone of the supplier's source tree and keep package-boundary assertions intact.
The supplier retains its private implementation.
Its governance counts one production package including itself.
A shared runtime package would require a separate cross-project decision.

Use [XML 1.0](https://www.w3.org/TR/xml/) for well-formedness, [XML Base](https://www.w3.org/TR/xmlbase/) for inherited bases, and the accepted catalog subset for application policy.
Use a stack of namespace-aware frames, effective bases and pending child catalogs.
Preserve the distinction between XML well-formedness and subsequent catalog policy checks.
Stage any observable diagnostics until the document's syntax is known.
A bounded event buffer or a validation pass followed by traversal can satisfy this ordering.
Measure the chosen approach against the existing byte, work, cancellation and memory constraints.
Preserve ordering, exact attribute namespace rules, text, comments and instructions.
Exclude interactive DOM construction, fragments, OWL transformations, DTD expansion and fetches from callbacks.
A completed single root and successful reader finalization precede child acquisition.
Map failures into existing public errors without exposing raw input.
Compare with the incumbent and [browser XML parsing](https://developer.mozilla.org/en-US/docs/Web/API/DOMParser/parseFromString) as independent observations.
Neither comparator defines the accepted grammar.

The reason for deliberate source separation is the fixed Java public contract and distinct WebVOWL catalog policy.
At each supplier update or material XML correction, compare the recorded inputs with the new source.
Review the delta, rerun common positive and refusal cases, and document adoption or deliberate divergence.
Keep the candidate's tests independent of its own output.
A missed upstream change, a supported equivalent or a second independent consumer reopens DRY-01.
No automatic source synchronization.

**Decisive refusal.**
The current catalog rejects a CDATA child even if it contains only whitespace.
The sibling's `XmlEventReader` sends both text and CDATA through the text callback.
Passing only the normalized string to the catalog consumer could silently accept that child.
Require explicit event provenance or a supported refusal mode that preserves the distinction.
Test an otherwise identical plain-whitespace child as the positive control.
Preserve the existing lexical precheck ahead of the parser and apply BOM handling once.
Do not fetch a queued child following a late malformed closing tag.
A partially delivered event sequence has no mapping authority.
The sibling counts the first element at depth 1.
Catalog nesting counts the root at zero, so accept 33 element levels and reject 34.
Exercise both sides before mapping limit options.

On the inspected Node 26.15.0 runtime, `DOMParser`, `XMLSerializer` and `document` are absent.
The first-party XML reader supplies no interactive SVG DOM.
The current `npm test`, `npm run check` and hosted application job require no browser installation.
The Jest environment is Node and the root lock provides no Playwright runtime.
The owner accepts this added prerequisite only for affected checks where necessary.
Existing [browser qualification](../../util/qualify-ontology-cache-browser.mjs) takes a caller-selected Playwright entry point.
Reuse the authorized runner for actual DOM, SVG and serialization assertions.
Keep transport, catalog event handling and policy checks in Node.
Pass only ordinary data across the [browser evaluation boundary](https://playwright.dev/docs/evaluating).
Native element and document objects stay in the page.
Reject a replacement DOM package, duplicate XML grammar, Jest global shim or silently skipped browser test.

Require the [browser result](#required-browser-result) for affected changes and before release.
Provide a local equivalent for developers.
Missing browsers or verdicts must fail the affected checks, including under selective testing.
Keep the normal Node-only tests independently runnable.
Verify resource setup, offline provisioning and failure reporting on a clean agent.
Playwright's npm latest was 1.66.0.
Browser binaries, execution rights and precise CI configuration remain to be verified and authorized.
If equivalent proof needs broader infrastructure than D2b permits, hold the migration and name the prerequisite.

### DEC-006 · Keep adjacent dependencies until their real owners can be replaced

| Candidate considered                                               | Evidence and reason to defer                                                                                                                                                                                                                                                                                                                           | Reopen when                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@hyperjump/uri` 1.4.1, latest 2.0.2                               | Generic [IRI syntax](https://www.rfc-editor.org/rfc/rfc3987.html) and relative-reference components are used by the package, UI and [cache identity](../../src/ontology-loading/ontologySourceIdentity.js). Browser [URL processing](https://url.spec.whatwg.org/) changes spellings. The sibling's adapted parser is private.                         | A supported equivalent covers all forms, preserves rejection and digest preimages, and supplier provenance permits a whole-removal claim.                                                                                                    |
| `n3` 2.13.12 and `jsonld` 9.0.0                                    | [Local opening](2026-11-23-local-owl-file-opening-implementation-plan.md) uses streamed graph evidence and per-base expansion events. The public OWL manager does not establish equivalence for lost relative terms or coincident graph names. See [TriG](https://www.w3.org/TR/trig/) and [JSON-LD processing](https://www.w3.org/TR/json-ld11-api/). | Public diagnostics distinguish unused relative vocabulary, missing bases, ambiguity and syntax errors under current bounds. Reassess bundled and derived code and [lazy chunk assertions](../../util/verify-webvowl-lazy-parser-chunks.mjs). |
| `rdf-canonize` 5.0.0 and `canonicalize` 5.1.0 plus JSON-LD's 2.1.0 | [RDFC](https://www.w3.org/TR/rdf-canon/) supplies canonical IDs. Corpus producers and tools use independent libraries. The [first-party JSON entry](../../packages/vowl/src/json.js) cannot be its own oracle.                                                                                                                                         | Independent evidence and all supplier paths can be retired without changing canonical bytes, cancellation or work accounting.                                                                                                                |
| Ajv 8.20.0                                                         | [Standalone generation](https://ajv.js.org/standalone.html) still leaves cache runtime helpers. VOWL uses runtime schemas, and the static builder bundles Ajv independently. Lint and test tools also resolve it.                                                                                                                                      | All active consumers have qualified alternatives, including error ordering, generation and build-tool distribution.                                                                                                                          |
| `@oddbird/popover-polyfill` 0.7.3                                  | A development declaration still ships via both application entries. The [native API](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API) needs real supported-browser coverage of dismissal, keyboard and focus behavior.                                                                                                                    | Existing support promises, both entries, Vite, the dependency rule and menu tests can all drop that path. No browser floor change here.                                                                                                      |

**Status of selection.**
Current npm identities came from [official registry metadata](https://registry.npmjs.org/) and the installed and locked packages.
The [D3 aggregate](https://registry.npmjs.org/d3/latest), [OwlAPI](https://registry.npmjs.org/@hadden-industries%2fowlapi/latest), [XML DOM](https://registry.npmjs.org/@xmldom%2fxmldom/latest) and [BCP 47](https://registry.npmjs.org/bcp-47/latest) are moving references.
Current suppliers are comparison inputs.
A and the repository-source direction for B were selected in round 1.
Rounds 2 and 3 established Java API compatibility, scoped source reuse and the browser verification boundary.
B still needs the qualified Git package and XML trial.
No new integration or organizational rights clearance is claimed.
Validate exact package and browser terms, licences, source obligations, patches, redistribution and offline use.
Check them against the project's AGPL and VOWL data licences before adoption.
Inspect embedded licences as well as root notices.
Unknown rights block that adoption.
No telemetry or external service is needed for removal.

## 6. Quality scenarios and contract traces

All measures here are proposed hard acceptance conditions for the applicable scope.
P0 failures stop that delivery.
P1 failures stop the affected capability until corrected.
The named role supplies evidence to the decision owner.
CHK IDs refer to section 8.
Production signals use existing diagnostics or controlled smoke observations, never a new collection service.

| ID, priority and owner      | Source, stimulus, artifact and environment                                                                                                                                                   | Required response and measure                                                                                                                                                                              | Verification, live signal and risk                                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QA-001 · P0 · integration   | A contributor installs with and without development dependencies, refreshes the lock in isolation or consumes a packed product. A fixture retains a target through an alias or copied asset. | Every selected target has zero active hits in all required populations. The negative control fails with the owner and path. An unresolved artifact cannot pass.                                            | CHK-01/09. Compare delivered file identities and inventory. A manifest count can conceal distribution.                                                  |
| QA-002 · P0 · renderer      | A reader opens MUTO and the benchmark under root and subpath hosting, drags and pins a node, zooms, interrupts an active transition, edits and exports, then replaces the drawing.           | Same selection, endpoints, label ownership, pin state and camera under the existing contracts. No stale event, unhandled error, extra simulation owner or missing interaction.                             | CHK-02/07. Observe first paint, interaction completion, fresh SVG and retirement. A split D3 instance can render the first frame and fail later.        |
| QA-003 · P1 · visualization | A reader toggles external coloring for zero, one, two and many distinct bases, repeated IRIs and deprecated elements during redraw and revision.                                             | Preserve base order and color strings in both modes. Ignore deprecated elements, preserve disabled reset and match the degenerate midpoint.                                                                | CHK-03. Compare exported fills and live node styles on a fixed fixture. Endpoints alone miss the one-group case.                                        |
| QA-004 · P0 · ontology      | A local upload or import reaches the worker with explicit and missing bases, XML, Turtle, TriG, JSON-LD or a malformed source.                                                               | Match retained bytes, source identity, statements, counts, role distinctions, display keys and checkpoint/capture round trips under the applicable profile. Preserve typed failures and network decisions. | CHK-04/07. Compare fixture source hashes, public outcomes and observed request destinations. A successful parse can lose meaning.                       |
| QA-005 · P0 · VOWL          | The same tag arrives via an in-memory edit, bytes and an OWL load, including large tails, repeated variants and irregular tags.                                                              | VOWL canonical bytes and rejection codes match independent rules. Poll on long runs. Detect a duplicate in different ASCII case. Preserve the distinct OWL loader contract.                                | CHK-05. Round-trip a labeled ontology. Drift can change identifiers or silently omit a label.                                                           |
| QA-006 · P0 · cache         | The cache supplies nested catalogs, duplicate names, malformed XML, a disallowed target or a conflicting binding during normal and degraded operation.                                       | Only a complete, verified binding admits bytes. Preserve exact accepted names, traversal order, typed diagnostics, fetch count and continuation. No external XML resolution or partial result.             | CHK-06/07. Observe the controlled request log and resulting document identity. An apparently valid URL can point to the wrong bytes.                    |
| QA-007 · P0 · runtime       | A user cancels or supersedes a load during catalog streaming, parsing or worker publication. Inputs approach existing limits.                                                                | No late publication, orphaned observer or replacement of the prior accepted graph. Preserve the limit that fires and its owner. No reduced ceiling.                                                        | CHK-04/06/07. Confirm cancellation, recovery and release of response bodies, timers, workers and pages after repeated cycles.                           |
| QA-008 · P0 · release       | A maintainer builds from the final head or encounters a partial install, stale worker, oversized entry or a failed site update.                                                              | Meet all existing byte gates. Reject mixed evidence and avoid releasing partial output. Demonstrate a compatible complete restore or contain the failure and qualify a forward fix.                        | CHK-08/09. Observe served hashes, import closure, graph opening and exports after deployment. A local green build alone cannot qualify hosted delivery. |

### Ownership, cost and failure boundaries

- **Rendering.** [The controller](../../src/app/js/controller/canonicalWebVowlController.js) owns accepted scene and generation.
  [The adapter](../../src/webvowl/js/runtime/d3RenderedGraphAdapter.js) installs bindings, waits for paint, aborts retired operations and exposes geometry.
  [The renderer](../../src/webvowl/js/runtime/renderedGraphInternals.js) owns selections, simulation, transitions and teardown.
  A namespace change must preserve link construction once on mount and the explicit refresh path.
  For N nodes, P properties and G external groups, keep grouping and application proportional to N + P + G per pass.
  Compare repeated passes, initial setup, retained listeners and emitted output separately.
  Do not promise faster frames from a smaller install.
- **Supplier.**
  A signed and pinned package supplies public parsing operations for roots and imports.
  The worker must publish only for the current operation.
  Preserve preview, ranking completion, checkpoint readmission and export isolation.
  Check compatible and preserve mapping, blank identities and annotations.
  Include named and default graphs together and local fallback-base retries.
  Keep original input bytes even if a diagnostic expands JSON-LD internally.
  Never replace a failed parse with an empty graph.
  A retry or per-import construction can multiply parse work.
  Measure documents, bytes, statements and occurrences.
  Include cancellation during the largest operation.
  Reuse [the existing worker policy](../../src/app/js/controller/canonicalVowlWorkerPolicy.js) and [budgets](../../packages/vowl/src/resourceBudget.js).
- **Language tags.**
  Reject invalid input before lowercasing.
  Retain ASCII spelling and grandfathered forms without registry substitution.
  [The existing implementation](../../packages/vowl/src/languageTag.js) scans bounded subtags and tracks distinct variants and extension singletons.
  Preserve case-insensitive duplicate checks without rescanning the prefix for each subtag.
  Independent rules and historical cases have a separate evidence role.
  They must not call the production predicate to decide expected acceptance.
- **Catalog.**
  The [source acquisition layer](../../src/app/js/controller/canonicalVowlSourceAcquisition.js) selects cache-enabled or direct loading.
  The cache keeps a catalog promise and verified parent/child bindings in the acquisition context.
  A selected verified binding and a previously accepted binding have their existing precedence.
  A catalog failure must go through the current diagnostic and fallback owner.
  Ordinary failure can continue to lookup and direct retrieval.
  Withdrawal or quarantine stops the affected source, and cancellation wins.
  Only the existing unreadable network/CORS case can reach materialization.
  Check that the disabled path never initializes the provider.
- **XML limits.**
  Preserve fatal UTF-8, omitted credentials, no referrer and redirect refusal on catalog fetches.
  Allow 8,388,608 bytes in total and at most eight distinct catalogs.
  Detect cycles and allow catalog depths zero through four.
  Before parsing, allow at most 100,000 literal `<` characters per file.
  Allow at most 100,000 elements per file and nesting through 32.
  Retain the 60,000 ms acquisition default and caller cancellation.
  Use [the existing byte reader](../../src/ontology-loading/boundedSourceBytes.js).
  Account for overlapping response bytes, text, parser state, queued links, mappings and ancestor traversal state.
  Check cancellation before continuation and publication.
  Preserve cooperative reader checks in addition to the fetch signal.
  Do not assume a fetch signal can interrupt a synchronous parser.
- **Consumption.**
  Carry `https://source.test/onto#one` through a nested `xml:base` mapping, the exact source digest, artifact path and `?source=…&binding=…` validation to the returned bytes.
  A wrong binding or changed byte must fail at the appropriate owner.
  Reject `rewriteURI`, foreign namespaces, conflicting targets and unsupported processing instructions before fetch.
  No new permissive catalog resolution, credential exposure or rewriting of user IRIs.
  Use synthetic fixtures only.
  Keep only aggregate counts and bounded reason codes.
  Exclude real uploads, source URLs, queries, tokens and response bodies from telemetry.

### What can fool the verifier

Before widening each slice, the independent verifier records the expected outcome, then observes the affected consumer.
Exercise faults only in authorized disposable inputs.
A failure at setup does not count as detecting the intended fault.

| Slice | Plausible false pass                                                                               | First observation that must reject it                                                                           | Valid neighbor to preserve                                                                          |
| ----- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 001   | No declaration but a test alias installs the target.                                               | Resolve the installed alias to its manifest and identify the importing edge.                                    | Historical attribution with no installed target passes this check.                                  |
| 002   | Vite returns JavaScript and first paint succeeds, but a second selection lacks transition methods. | Interrupt the real slider command, then complete a fresh zoom and export with a reused cache.                   | One shared instance works with any direct import ordering that satisfies the registration contract. |
| 003   | Both endpoint colors match while a singleton uses the first stop.                                  | Select gradient explicitly and inspect the singleton's live and exported color.                                 | Insertion-ordered map values and ordered entries may produce the same result.                       |
| 004   | The dependency selector and axiom count match while a property changes category.                   | Compare the managed keys for A and both worker strategies.                                                      | A without its domain still permits a data property.                                                 |
| 005   | The candidate generates its own expected language decisions.                                       | Flip a stored acceptance decision and change an accepted spelling independently. Both differences must surface. | `EN-gb` becomes `en-gb` and `i-klingon` stays grandfathered.                                        |
| 006   | A parser flattens CDATA into whitespace or follows a child before finishing the parent.            | Observe refusal and zero child requests on both adverse inputs.                                                 | Plain whitespace and a complete parent allow a valid nested binding.                                |
| 007   | Every remaining Jest test passes after an SVG case disappears.                                     | Omit one required browser case and require the receiving job to reject the run.                                 | Pure geometry tests still execute on a host without a browser.                                      |
| 008   | A stale worker or imported chunk still returns 200.                                                | Match the served worker and its imports to the candidate inventory, then exercise a real load.                  | An unchanged content-addressed asset with identical bytes can be shared.                            |

### State and recovery at the consumer

Use separate handles for the action and the observation.
Control time and completion at the indicated boundary, then repeat in the opposite order.
Compare actual publications, requests and downloaded bytes.
Multiple paint callbacks do not imply multiple accepted revisions.

| Starting state and actor                                                                   | Deciding boundary and winning effect                                                                                                                                                                             | Opposite order, repeat and recovery                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accepted drawing G, revision R. The user starts a zoom or submits an edit.                 | The renderer settles the transition. The controller checks the ticket before `acceptRevision`. On a valid edit observe one successor revision, current selection and matching export.                            | Replace the drawing first. Retired callbacks must not change its camera, selection or download. A request carrying stale G or R gives `EDIT_REJECTED`. A completed edit before replacement remains observable until replaced.                   |
| A prior document is accepted. A worker prepares load L, then the user cancels or starts M. | Hold the result before controller acceptance. Cancel L or complete M first. L contributes no later accepted document or error on M. The old document remains recoverable on failure.                             | Let L commit first and observe it once. A later cancelled M must leave L available. After a lost reply inspect the session generation, revision and export before deciding whether work remains. Never blindly replay a mutation.               |
| A fresh acquisition context has no mapping for the IRI.                                    | `acquire` checks blocking, context binding, verified selection, complete catalog, lookup and direct transport in that order. `remember` checks the signal before recording the binding and calling `onAcquired`. | Repeat in the same context. Expect a byte copy with no new fetch or acquisition callback. A new context must establish its own authority. Reject a fabricated selection. Withdrawal or quarantine blocks the next acquisition even when cached. |
| The client verified evidence and the artifact GET returns 503.                             | With a permitted delay, retry that immutable GET once under the same signal. For 503 then 200 count two GETs, no repeated admission and one verified result.                                                     | Abort during delay or exceed the deadline and observe no retry. A second 503 ends this attempt. Count any outer fallback separately. No wrong bytes enter the context.                                                                          |
| A shared policy read has two callers.                                                      | Cancel the transport owner while the other caller still needs the policy. The surviving caller may make its one bounded independent read.                                                                        | Cancel only the waiter and ensure the owner still completes. Repeat with a successful shared read and verify one policy fetch. A failed pending read must not poison the next eligible attempt.                                                 |

**Predecessor data.**
Capture genuine archives and corresponding original downloads with the incumbent before 004.
[Source archive admission](../../packages/vowl/src/sourceArchive.js) accepts `{ version, evidence, sources }` with one `{ document, bytes }` entry per document.
Replay a v1 archive without optional `parsingMode` and v2 local examples with `localSource.fallbackBaseIri` null and with an explicit IRI.
Preserve the presence or absence of that field under its version.
Exercise both supported parsing modes.
Compare document IDs, digest, bytes, optional fields and source order by their actual keys.
Readmission requires no request, parsing or rewrite.
It does not confer current loading or cache authority.

Change one byte, add an unknown evidence field or use an invalid mode and expect `CHECKPOINT_INVALID`.
An unsupported version gives `CHECKPOINT_VERSION_UNSUPPORTED`.
Repeat admission and open a genuine candidate-produced archive in the qualified predecessor before promising rollback.
Keep the originals immutable.
Stop on a required migration or an incompatible first write.
No change to archive format, saved user state or data retention is planned.

## 7. Vertical delivery slices

### Slice entry conditions

Begin with the smallest authorized experiment in 001.
Establish each prerequisite on the selected inputs and report the resulting disposition in the existing task.
The rows below describe technical dependencies.
Permission for each effect and exact configuration change is separate.

| Slice and current status                 | Start condition and responsible implementer                                                                               | Result that unlocks the next step                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 001 · Discovery ready                    | Integrator identifies the accepted base, existing changes, separate disposable destinations and available observers.      | Demonstrate a real positive and negative case plus a valid neighbor. Hand off only the populations with known ownership and usable checks. |
| 002 · Awaiting 001 for A                 | Renderer maintainer has the A1 graph, real module test and predecessor cache.                                             | Verify 16 removals, separate aggregate exit, equivalent interaction, force and tools. Enables 003 and A1 qualification.                    |
| 003 · Awaiting 002                       | Renderer maintainer has a working A1 build with the scale and independent expected colors.                                | Six further identities absent and the gradient survives redraw and export. Enables A qualification.                                        |
| 004 · Supplier discovery after 001 for B | Integration owner freezes the producer and current corpus. Local package, mapping and fetch trials can report separately. | Require all three trials, consumer checks and rights for B1 cutover. Enables 005 and the supplier half of 007.                             |
| 005 · Awaiting 004 for removal           | VOWL maintainer captures reference decisions while the patched comparator is still present.                               | Replay detects the faults after uninstall and no parent remains. Enables B2 qualification.                                                 |
| 006 · Discovery after 001 for B          | Cache and browser maintainers use the same frozen XML inputs as 004. A remote fetch is unnecessary for this trial.        | Both the catalog trial and real browser case with missing-verdict control must succeed. Enables the second half of 007.                    |
| 007 · Awaiting 004 and 006               | Cache maintainer has the qualified supplier, rights, complete test mapping and a witnessed job.                           | The catalog and eight test files have working successors. No DOM package remains. Enables B3 qualification.                                |
| 008 · Awaiting each selected candidate   | Integrator and independent verifier have a frozen cumulative build and compatible predecessor.                            | Admit only the demonstrated sets. Repeat on the combined head before a combined claim. Release remains a separate decision.                |

An observed failure can complete a discovery experiment while holding the corresponding cutover.
Record the input, expected and actual observation, failure owner, next bounded check and retained evidence.
Close task-owned pages, servers and processes, then recycle only verified disposable outputs.
An unavailable observer leaves that boundary unobserved.
Continue unaffected work.

The slices name the comparison and predicted edit seams.
At execution bind them to authorized literal paths and the checks the selected runner can witness.
Use one integration writer for the shared lock, tests, bundle rules and notices.
No parallel writes across their common ownership.

### SLICE-001 · Demonstrate the baseline and removal detector

**Discovery only.**
Start on the accepted discovery scope and base.
**Trace** REQ/AC-001, 002, 007 · QA-001, 002, 008 · DEC-001, 002, 006 · CHK-01, 02, 07, 08.

1. Capture the real starting diff and current lock, installed identities, cache policy and immutable fixture hashes.
   Reproduce the baseline failures separately.
   Compare the six affected corpus README files with those before `896c6346`.
   Do not alter a pin, skip a case, change a formatter exclusion or restore user content.
   Resolve exact corpus custody in its own approved change if needed.
   Independent work may use the approved original fixture snapshot for diagnosis.
   A passing historical-input run cannot clear the checkout gate.
   For an ordinary handoff apply the method's unrelated baseline failure rule only with matching evidence.
   Require the original receipt, identical failing assertion and independent passing evidence.
   Qualification and explicit green obligations still require passes.
2. Start small.
   On the authentic development installation run `npm explain d3-axis` and locate its path through `d3`.
   Reconcile this with the lock, package manifest and [ESM build test](../../src/d3EsmBuild.integration.test.js).
   The current installation must **fail** a proposed zero-`d3-axis` assertion even if no axis code reaches a chunk.
   Use a separate authorized minimal npm fixture with a retained component such as `d3-selection`.
   Confirm `d3-axis` is absent, then add a dev-only alias to its locked version.
   Require the full install to identify the real name and parent and the production install to show absence.
   Leave a historical reference in place.
   If the detector cannot tell these cases apart, fix that observation first.
3. Run the existing [development-server test](../../src/d3EsmDevelopmentServer.integration.test.js) and open MUTO through ordinary Vite.
   Identify the modules the browser uses, complete a slider zoom, export SVG and reparse it to confirm the same graph.
   Preserve the actual predecessor cache for 002.
   Submit one real inventory and the matching build to the intended verifier.
   On refusal identify the missing selector, artifact or host before producing the full evidence set.
4. Only then extend controls to a test import, packed alias, lazy worker and copied asset.
   Reuse [production bundle tests](../../src/productionBundle.integration.test.js), [consumer boundaries](../../src/owlapiConsumerBoundary.architecture.test.js), [dependency selection](../dependency-graph-and-tests.md) and existing output inventories.
   Compare a known target in a controlled payload with a renamed file of the same bytes.
   A filename-only detector must fail this trial.
5. Reconcile each selected name with its version, parent, actual path, active role, output owner and detection gaps.
   A previously unknown consumer changes the target's path list and proof before work proceeds.
   Preserve the inputs for the next authorized trial.
   No product cutover here.

### SLICE-002 · Open, operate and export a graph without the D3 aggregate

**After** 001 and D1.
**Trace** REQ/AC-001, 002 · QA-001, 002, 003 · DEC-001, 002 · CHK-01, 02, 03.

- Under `src/webvowl/js/runtime/`, move `renderedGraphInternals.js`, `legacyForceSimulation.js`, `initialTreeLayout.js`, `captureRenderedDrawing.js` and `colorExternalsSwitch.js` to the public operations in DEC-002.
  Retain `d3-scale` for this differential.
  Declare directly imported modules at the root and use npm to resolve the lock.
  Preserve [the renderer seam](../../src/renderedGraphDecoupling.architecture.test.js).
  No application-level D3 global or aggregate substitute.
- Reconcile runtime tests, the [VM linker](../../src/webvowl/js/runtime/d3RenderedGraphAdapter.test.js), [drag mock](../../src/webvowl/js/runtime/renderedGraphEditing.test.js), [timer tests](../../src/webvowl/js/runtime/legacyForceSimulation.test.js), [label forces](../../src/webvowl/js/runtime/labelForceState.test.js), the shared text, label-width and arrow tests, and `navigationMenu.test.js`, `pauseMenu.test.js` and `zoomSlider.test.js`.
  Prove an obsolete global setup is unused before removing it.
  Test module identity and behavior with real installed ESM and the split-instance control below.
- [The historical force loader](../../util/benchmark-legacy-force.mjs) currently requires a literal aggregate import.
  Supply the exact timer and dispatch imports for supported historical shapes in isolated comparison code.
  Preserve source hashes and reject unrecognized baselines.
  The [benchmark test](../../util/benchmark-legacy-force.test.js) also supplies `HEAD` as its baseline.
  Before commit, `HEAD` can still contain `from "d3"` and hide a loader that rejects the migrated source.
  Exercise the new direct `d3-dispatch` and `d3-timer` imports as well as both historical layouts.
  Keep the packed kernel's shared `Label` identity and bind the actual resolved commit to the result.
  Do not install the aggregate for replay.
  [Rendering benchmarks](../../util/benchmark-rendering-force-layout.mjs) currently read `packages["node_modules/d3"].version` from the lock.
  Import the force operations from `d3-force` and report their resolved module identity with the lock digest.
  Verify both comparison variants start without an aggregate entry.
  Retain `d3Version` as historical metadata only when reading old results.
  [Example regeneration](../../util/regenerateCanonicalExamples.mjs) retains seeded force behavior.
  Compare into authorized disposable output, never overwrite shipped examples as a test.
- Verify 16 whole removals and the separate aggregate exit in clean development and production.
  Check every required operation at root and `/webvowl/`.
  Verify the force reference and A/A control before comparing algorithms.
  If the consumer graph differs, hold the complete module/lock change together.
  Release only against the A1 claim.

#### First interaction after upgrade

1. Compare a fresh optimizer directory with a restart over the predecessor's real Vite cache.
   Keep that directory outside any installation replaced by `npm ci` and preserve its metadata between runs.
   Also launch and restart the ordinary configured server in an isolated checkout with its default cache.
   Exercise `/` and `/webvowl/`.
   Keep `optimizeDeps.force` and inclusion of `vowl` and `vowl/owl` operative.
   Do not clear the cache as the remedy or add a launch flag that hides broken configuration.
2. Keep the existing stale-marker test for `vowl_owl.js`.
   Trace installed hashes and exports through Vite's transformed imports to actual browser responses.
   In `src/d3EsmDevelopmentServer.integration.test.js` replace the first-match and 1,000-character proxy.
   Follow the renderer's imports and exercise their exports, including through small forwarding modules.
   In `src/d3EsmBuild.integration.test.js` distinguish `d3` itself from `d3-*` component owners.
   Require the used component operations, reject the modern aggregate and retain the classic-asset checks.
   Test a working short entry and reject an incorrect long response even when the server returns 200.
   Load an OWL document in the worker after first paint.
   Observe one model owner across the linked core and lazy entry.
   Repeat after an unchanged restart to allow legitimate reuse.
3. In an isolated page give the renderer a distinct selection instance without transition registration.
   Confirm that condition on the **actual selection** before exercising the command.
   Removing a direct import may still activate the extension through `d3-zoom`.
   The renderer test must detect the missing operation even if the build passes.
   Dispose of the page and repeat with the shared instance.
4. With a mounted drawing schedule `setSliderZoom` and abort synchronously before the first timer flush.
   The duration is 1 ms.
   Avoid a wall-clock race.
   Expect completion `false`, then expect `true` for a fresh valid command.
   Repeat with the first command allowed to settle before interruption.
   Check the resulting transform, signal cleanup and the next drawing's state.
   Invalid input must leave the last valid viewport intact.
   Preserve numeric strings, configured clamping and the last usable viewport while the host is unmeasurable.
5. Exercise the visible slider with keyboard and pointer to the same target.
   Match camera, focus behavior and exported geometry after settling.
   Test drag and release, pause and resume, retained pins and selection after a redraw.
   Replace the drawing during an active gesture and observe no late edit or stale export.
   Run this journey against the production output too.

### SLICE-003 · Preserve external color semantics without the scale branch

**After** 002.
**Trace** REQ/AC-001, 002 · QA-001, 003 · DEC-002 · CHK-01, 03.

Replace only scale construction in `colorExternalsSwitch.js`.
Add an adjacent `colorExternalsSwitch.test.js` if the existing runtime fixtures cannot establish the fraction and precedence.
Freeze expectations before uninstall using DEC-002 and the two stops.
The installed scale produced the endpoint and midpoint strings below.
Confirm them against the independent HSL rule.

1. Start with external coloring enabled in the default `same` mode.
   Set `gradient` explicitly.
   With zero eligible elements expect no color writes.
   Give a node and property the same eligible base and a deprecated external a different one.
   Expect one group.
   Both eligible elements receive `rgb(164, 45, 222)`.
   The deprecated element keeps its own style.
   A zero fraction or counting the deprecated base must fail.
2. Add a second eligible base.
   Expect `rgb(51, 102, 204)` then `rgb(238, 40, 103)` in first-seen order, nodes before properties.
   Repeat an earlier base late in the list and reverse the first appearances.
   With three groups the center matches the singleton.
   Compare raw strings at the filter and resolved colors on the live and reparsed exported SVG.
3. Switch to `same`, disable coloring, re-enable and replace the drawing.
   Expect the first stop for all eligible groups in `same` and `null` overrides on disable.
   Preserve identities, order, deprecated styles and reset behavior.
   Verify A2 absence in both installations.
   A hidden scale user, changed color or missing proof holds A2.
   A1 remains independently assessable.

### SLICE-004 · Open real ontologies without the old RDF/XML dependency chain

**After** 001 and D2.
**Trace** REQ/AC-001, 003, 007 · QA-001, 004, 007 · DEC-003 · CHK-01, 04, 07.

1. Use DEC-003 and the [supplier comparison](#supplier-comparison) on the frozen producer.
   Compare a local pack of committed bytes with the installed package in a clean, authorized trial.
   Exercise one known-good local file through the actual worker and original download.
   Test a malformed sibling and an explicit import refusal.
   Keep an unqualified local success available for diagnosis only.
2. Fetch that Git SHA with an empty disposable cache, then repeat installation from the same lock.
   Require matching package identity, file set, public exports, text and browser results in the intended CI environment.
   Refuse a different commit with the same version, a link to the checkout or a modified installed file.
   If npm's Git lock record conflicts with the assertion, show the generated record and the verifier's refusal.
   Resolve the contract before cutover.
3. Compare limits, cancellation, fallback bases, archived evidence and typed failures.
   Verify direct and imported document roles and retained bytes.
   Inspect Vite assignments and [notice generation](../../packages/vowl/scripts/retain-notices.mjs), including nested licence files the current collector may not see.
   Run [the notice tests](../../packages/vowl/test/retained-notices.test.js) for inherited selectors and mismatched owners.
   Separately generate notices for the approved Git selection.
   Compare the actual package's nested grants with the generated notices and packed contents.
   The generator writes both `packages/vowl/THIRD-PARTY-NOTICES.md` and `packages/vowl/LICENSE`.
   Review both outputs before freezing the candidate.
   Retire the version-specific Saxes fallback when its last active consumer leaves.
   Preserve `packages/vowl/LICENSES/saxes-6.0.1.txt` as historical evidence.
   Keep the general missing-licence failure and demonstrate it with an unrelated fixture.
   Reconcile embedded provider provenance and B1 absence through clean install and emitted supplier code.
   A reachability, rights or semantic gap holds this cutover and its dependent deliveries.
   A and independent XML feasibility may continue.

### SLICE-005 · Verify language tags without installing the old parser

**After** 004.
**Trace** REQ/AC-001, 004 · QA-001, 005 · DEC-004 · CHK-01, 05.

Follow the sibling’s `docs/plans/2026-12-08-fewer-runtime-dependencies.md` SLICE-018.
Prepare the independent evidence in DEC-004 before crossing the removal boundary.
Cover `i-klingon`, `en-GB-oed`, `zh-min-nan`, `EN-gb`, private use and extensions, `de-1901-1901`, `en-a-foo-A-bar`, `en-x` and non-ASCII lookalikes.
Use an end-to-end annotation through canonicalize, encode and decode.
Confirm source text is unchanged.
Require `de-1901-1901`, `en-a-foo-A-bar` and `en-x` to fail VOWL normalization.
Detect both an accepted duplicate and an altered case mapping without invoking the old parser.
Reorder two generated inputs and require the input digest check to fail before any result is credited.
First prove the last other parent is gone.
Then remove VOWL's comparator import and declaration.
Retire the exact `bcp-47@3.0.0` patch registration, patch file and lock metadata together.
Retain unrelated patches.
A clean full installation and the oracle must now work without the parser.
If a parent remains, keep its required patch and report B2 incomplete.

### SLICE-006 · Prove first-party XML consumption and independent DOM coverage

**After** 001 and D2.
**Trace** REQ/AC-005, 006 · QA-002, 006, 007 · DEC-005 · CHK-06, 07.

**Catalog trial.**
Start from [the nested catalog test](../../src/ontology-loading/oasisXmlOntologyCatalog.test.js) and [the protocol fixtures](../../src/ontology-loading/contracts/fixtures/protocol-cases.v1.json).
Use a synthetic record with real bytes, computed source key, verified resolution identity and artifact digest.
Replace the parser test's repeated-letter tokens.
Recompute any fixture records that bind the requested IRI.
Literal placeholder digests can pass the parser while failing the client.

1. Use the same XML source revision as 004.
   Through `createCachedOntologySourceAcquisition` call `acquire` for `https://source.test/onto#one` with an empty context.
   Serve `/ontology/catalog-v001.xml` with group `xml:base="/ontology/catalogs/"` and `nextCatalog` pointing to `nested.xml`.
   The child maps only the exact name.
   Escape the target query separator as `&amp;` in XML.
2. Observe one root GET then one child GET.
   Verify the exact name including the fragment, query order and evidence chain in [ontologyResolutionEvidence.js](../../src/ontology-loading/ontologyResolutionEvidence.js).
   Allow independent evidence reads to overlap.
   The artifact GET follows verification, delivers exactly the expected bytes and produces one accepted binding.
   No pointer lookup, direct fetch or materialization in this case.
   Repeat through the warm and cancelled paths in section 6.
3. Vary one thing at a time.
   A second identical mapping produces `CACHE_CATALOG_DUPLICATE`.
   Reject the catalog binding on conflicting mappings, whitespace CDATA or late parent failure after queuing a child.
   Check [diagnostic order](#catalog-diagnostic-order) even if direct transport later succeeds.
   No queued child is fetched after parent failure.
   Test the corresponding success with plain whitespace.
   A repeated completed child URL is visited once, while an active cycle fails.
   Count diagnostics and any permitted fallback separately from catalog success.
4. Swap query parameters or change one artifact byte.
   Require refusal by `acquireBinding` even if parsing succeeded.
   Exercise `acquire` separately with a controlled lookup miss and direct success.
   That success must be attributed to direct transport.
   Distinguish unreadable transport, readable HTTP errors, withdrawal, cancellation and disabled cache.
   Only the unreadable case may initiate materialization.
   Check the limits and pre-allocation behavior in section 6 in Node without DOM globals and in supported engines.

#### Catalog diagnostic order

The incumbent parses each whole file before walking its elements.
A streaming replacement could report a duplicate and then discover that the XML was malformed.
Conversely, discarding every diagnostic on failure would lose legitimate warnings.

The following control used the unchanged checkout at `c9a430a4` on 15 December.
It exercised `readOasisOntologyCatalog` and `createCachedOntologySourceAcquisition` with in-memory responses.
Repeat the nested catalog fixture's exact name and vary only the indicated input.
Supply a pointer lookup returning 404 and a direct resolver returning known bytes for the acquisition cases.
The table reports public acquisition diagnostics before that fallback.

| Catalog input                                                                    | Required observation before lookup                                                                       |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Plain whitespace, no mapping                                                     | No diagnostic. The empty catalog is valid.                                                               |
| Whitespace inside CDATA                                                          | `CACHE_PROTOCOL_INVALID`. No mapping.                                                                    |
| Two different valid targets for one name                                         | `CACHE_CATALOG_DUPLICATE` then `CACHE_PROTOCOL_INVALID`.                                                 |
| Two identical mappings, queued child, closing `</group>` instead of `</catalog>` | Only `CACHE_UNAVAILABLE`. No duplicate and no child fetch.                                               |
| Same valid parent with correct close, malformed child                            | `CACHE_CATALOG_DUPLICATE` before the child request, then `CACHE_UNAVAILABLE`. No partial parent binding. |

For each row expect one lookup, one direct read and one acquisition callback.
Repeat with the same context and require a distinct byte copy with no new effect.
For the positive parser control, two identical targets alone emit one duplicate and produce one mapping.
Keep this control separate from the verified artifact success in step 2.
Check the public codes and ordering without copying private parser exceptions into the replacement.

#### Browser trial

On a clean authorized runner use the real drawing and the `export_visualization` SVG case in `webMcpExport.test.js`.
Parse the saved bytes in the page and compare namespace, expected marker references, labels and geometry.
Cancel a replacement and inspect the last successful download.
Use loopback fixtures.
Intentionally omit the case, then run without the required executable.
The consuming check must fail both times.
Measure browser setup and execution separately.
Keep the old assertions until this succeeds.

Select the proven minimal adaptation for 007 when the public consumer, rights and test strategy pass.
Otherwise retain the current consumer and disclose the failed fit.
Reconcile the source delta if 004 selects a newer producer revision.
Do not request a private-reader export.
Qualify affected browser checks on a clean agent before retiring the relevant Node assertions.
A negative discovery result does not close B3.
Recycle experimental scaffolding after retaining evidence.

### SLICE-007 · Complete the XML DOM exit in production and verification

**After** 004 and 006 under D2a and D2b.
**Trace** REQ/AC-001, 005, 006 · QA-001, 002, 006, 007 · DEC-001, 005 · CHK-01, 02, 06, 07.

Adopt the proven first-party catalog adaptation in `oasisXmlOntologyCatalog.js` and the real cache composition.
Keep validation, byte ownership, fetch authority, exact timeouts and diagnostics in their original owners.
Transfer behavior by named case from every XML test consumer below.
A migrating test must pass through the new consumer before retiring its predecessor.
Fail on absent browsers, missing cases, unreachable imports or unobserved verdicts.
Do not replace browser semantics with an imitation of the DOM.

- `src/webvowl/js/graphRendering.test.js` covers finite geometry and repair of external edits.
  `src/webvowl/js/graphViewport.test.js` covers atomic zoom and translation, hidden hosts and bounding-box fallback.
  Keep pure calculations in Node.
  Exercise actual element measurements and attribute updates in the page.
- `src/webvowl/js/runtime/renderedGraphEditing.test.js` covers initial paint, selection, editing and mount versus refresh.
  Check retained identities on visibility changes and retirement during a drag.
- `src/webvowl/js/elements/links/ArrowLink.test.js` and `src/webvowl/js/elements/links/BoxArrowLink.test.js` retain marker orientation, attachment, inverse offsets and separate marker ownership.
- `src/webvowl/js/elements/labelWidthTransition.test.js` and `src/shared/js/util/AbstractTextElement.test.js` retain cancellation and the semantic text classes on dark and light backgrounds.
- `src/app/js/webmcp/webMcpExport.test.js` covers serialized SVG.
  Reparse and compare tree semantics, namespaces, markers and text under the existing export contract.

**Coverage accounting.**
Capture the predecessor's expanded test names and parameters by file, including negative assertions.
Map each to the successor runner, case, engine where required and observable result.
A split test needs every part.
A merged test must still distinguish each outcome.
Compare the expected set with actual completed results for the same candidate.
Fail missing, skipped, duplicate-only, crashed or stale results even if totals agree.
Show that an affected source change selects browser work and a missing verdict blocks release.
An unrelated pure Node check must still run.
Check the final required job including its reuse path.

Retire the package, its positive dependency assertion and obsolete vendor group together.
Replace them with explicit absence, disabled-cache behavior and lazy ownership evidence.
Prove QA-006 from real main-thread composition and linked worker builds.
Hold if reconciliation finds a dropped test or unsupported XML outcome.
Leave an already qualified B1/B2 release intact.

#### Required browser result

Prefer a blocking step within the existing `application` job for the migrated cases.
Keep browser provisioning confined to that check and leave the normal Node commands usable alone.
Use the current full check selection for code changes and preserve documentation-only skips.
An unknown selection must run the affected proof.
Measure clean setup and execution against the existing 15-minute job timeout in 006.
If a separate job proves necessary, update every receiver below in the same authorized change.

- The [workflow](../../.github/workflows/webvowl-ci.yml) supplies a fixed `required.needs` list.
  [The gate](../../util/ciEvidence.mjs) checks named results, then the reuse path checks exact job and receipt inventories.
  On `c9a430a4` a synthetic full run with an extra failed `browser` result passed `requireChecks`.
  Propagating the failure through `application` produced `Unexpected application result`.
  A new job must participate in `needs`, `requireChecks`, `expectedResults`, `checkJobs` and receipt verification.
- Reconcile the required case list with completed outcomes before reporting success.
  Bind the run to the tested tree, workflow, engine and case inventory.
  Keep an absent, skipped, crashed or incomplete mandatory run from producing a reusable pass.
  A stale or insufficient PR receipt must cause fresh execution.
  Preserve fresh corpus verification on the reuse path.
- Exercise [workflow tests](../../util/ciWorkflow.test.js) and [evidence tests](../../util/ciEvidence.test.js) through [the actual gate command](../../util/ciEvidenceCommand.mjs).
  Cover success, failure, missing cases, equivalent reuse, stale receipts and documentation-only selection.
  Observe the final required result on the hosted workflow before retiring the previous assertions.

### SLICE-008 · Prove delivery, rehearse recovery and reconcile the selected names

**After** each requested deliverable's final producer.
**Trace** applicable REQ/AC-001–007 · QA-001–008 · DEC-001–006 · CHK-01, 07, 08, 09.

Compare the full candidate with the undertaking's base.
After final lock or packaging changes recheck manifests, external and embedded suppliers, imports and peer identity.
Verify retained notices, packlists, output and served files.
Reconcile all cumulative obligations and applicable independent results.
Demonstrate the recovery in section 9 in isolation.
Record exactly which target sets pass and which are held.
No publication or broader dependency retirement is implied.

**Recovery rehearsal.**
In isolation record the predecessor's index, ownership manifest, worker and recursive imports.
Capture static output and browser observations.
Load it once.
Publish the entire candidate to a second isolated root.
At the candidate worker URL first serve different predecessor bytes, then in a separate run omit one lazy import.
If worker bytes are identical, vary a changed member of its import closure.
The verifier must identify each mismatch by path and digest before declaring success.
Serve the intact candidate and repeat from clean and retained profiles.
Switch the test route back to the complete predecessor.
After refresh, re-open the same input, exercise an import and compare the exported result and original download.
Check both bases.
Retain the reader and release identities for each observation.
Never perform the exercise against a live deployment.

## 8. Verification and configuration handoff

The following IDs label **planned evidence**, not successful runs.
Commands and harness arguments come from the inspected [scripts](../../package.json), [CI](../../.github/workflows/webvowl-ci.yml), [CI guide](../continuous-integration.md) and named owners.
Bind the commands to the actual applicable verifier.
Reconcile selection against current native inventory, including tests moved out of Jest.
Preserve the full obligation if affected selection or receipt reuse is incomplete.
Use separately authorized, fresh destinations outside synced storage for installs and results.

### First commands for a selected slice

Use the repository root in an authorized isolated installation.
These PowerShell examples are focused probes.
Run each separately and inspect its exit, case selection and outputs.
Resolve failures before dependent checks.
The first pair establishes the actual A1 parent and current build and server behavior.
Retain the linked worker restart test.
Add the observations in 002 before treating the test as evidence of renderer equivalence.

```powershell
npm explain d3-axis
npm test -- --runInBand --runTestsByPath src/d3EsmBuild.integration.test.js src/d3EsmDevelopmentServer.integration.test.js
```

For the force comparison bind `$base` to the verified pre-change commit that owns the intended source shape.
This example uses the inspected identity.
Keep these diagnostic samples separate from timing claims.
With the maintained fixture expect exact A/A state, zero displacement and one termination.
Changing theta must yield positive displacement and fail exact state.

```powershell
$base = 'c9a430a4fd5536598a74bdf8bb241ff7d9275e76'
node util/benchmark-legacy-force.mjs --baseline-ref $base --fixture wvowl-medium-sparse --runs 1 --warmups 0 --diagnostic --aa
node util/benchmark-legacy-force.mjs --baseline-ref $base --fixture wvowl-medium-sparse --runs 1 --warmups 0 --diagnostic --theta 1.2
```

For 004–007 use the actual package boundary, worker, language and catalog consumers.
The last line captures the predecessor failures separately.
Keep those results distinct from a new failure in a replacement.

```powershell
npm test -- --runInBand --runTestsByPath src/owlapiConsumerBoundary.architecture.test.js packages/vowl/test/compatibleLoading.test.js src/app/js/controller/canonicalVowlWorkerCache.test.js
npm test -- --runInBand --runTestsByPath packages/vowl/test/scalars.test.js packages/vowl/test/resourcePolling.test.js
npm test -- --runInBand --runTestsByPath src/ontology-loading/oasisXmlOntologyCatalog.test.js src/ontology-loading/ontologyMaterializationClient.test.js src/ontology-loading/ontologyCache.test.js
npm test -- --runInBand --runTestsByPath packages/vowl/test/corpusProvenance.test.js packages/vowl/test/owlCorpus.test.js
```

Supply the approved Playwright `index.mjs` path, active loopback URL and a distinct empty evidence destination per run.
Use the actual OpenSSL and Firefox executable paths and the verified production directory.
Repeat the cache command with `firefox` and `webkit` and fresh destinations.
The canonical runner accepts a Chrome executable and an isolated profile.
No command installs a browser.

```powershell
node util/qualify-ui-graph.mjs $playwright $devUrl $uiEvidence
node util/qualify-ontology-cache-browser.mjs $playwright chromium $devUrl $cacheEvidence $openssl
node util/qualify-production-ontology-worker.mjs $playwright $devUrl $workerEvidence $firefox $productionDirectory
node util/qualify-canonical-browser.mjs $chrome $profileDirectory $canonicalEvidence
```

The commands above are existing entry points.
The split-selection test, strategy fault, new catalog cases and browser reconciliation still need harness work.
Add it in the owning slices.
A current runner's exit alone cannot establish those results.

### Focused checks

The Jest paths below name the original owners.
After 007, select surviving Node cases by their current literal paths.
Run every migrated case through its mapped browser successor, including those from CHK-02 and CHK-03.
A deleted Jest path or a no-tests pass cannot satisfy a migrated obligation.

- **CHK-01 · Inventory and drift.**
  Read all applicable manifests, patches, lock packages, vendor provenance, test imports and synthetic modules.
  Compare fresh `npm ci --include=dev --ignore-scripts` and `npm ci --omit=dev --ignore-scripts` in separate roots.
  Record `npm ls --all --json` and the production equivalent with `--omit=dev`.
  Use `npm explain <name>` on unexpected parents and inspect installed paths.
  Compare `npm pack --workspace=vowl --dry-run --ignore-scripts --json` with the packed payload.
  The [private VOWL workspace](../../packages/vowl/package.json) inherits the root `$owlapi` override.
  A tarball by itself cannot establish how that selector resolves.
  Use [the shared resolution test](../../util/npmDevelopmentToolchain.test.js) and load `vowl/owl` from the clean root.
  For a packed smoke test use a disposable consumer with the same approved root selection.
  Verify both imports reach the same package and reject a different owner under the local name `owlapi`.
  Standalone publication of VOWL is outside this batch.
  Use separate build-tool installation and pack evidence.
  Check both the approved lock and an isolated fresh resolution to expose range, peer and publisher drift.
  Never update unrelated dependencies to improve counts.
  Exercise removal controls on disposable inputs only.
  Exercise a real load in the production-only installation to establish consumption.
  Vite and the shipped popover loader require a development-enabled build.
  Check both the built result and the installed populations.
- **CHK-02 · Real module and renderer behavior.**
  Use `npm test -- --runInBand --runTestsByPath` with `src/d3EsmBuild.integration.test.js`, `src/d3EsmDevelopmentServer.integration.test.js`, `src/productionBundle.integration.test.js`, `src/productionModuleFormat.architecture.test.js`, `src/renderedGraphDecoupling.architecture.test.js`, `src/canonicalRuntimeSeam.architecture.test.js`, `src/webvowl/js/runtime/d3RenderedGraphAdapter.test.js`, `src/webvowl/js/runtime/renderedGraphEditing.test.js` and the changed consumers.
  The dev test currently probes one specifier.
  Extend proof to the needed operations at both bases.
  Check drag, release, interruption, reduced motion, keyboard navigation and export.
  Verify that late callbacks cannot reach the next drawing.
  The VM double cannot establish bundler or browser behavior.
- **CHK-03 · Force and color preservation.**
  Use the same Jest route for `src/webvowl/js/runtime/{legacyForceSimulation,legacyForceQuadtree,labelForceState,initialTreeLayout}.test.js`, `src/webvowl/js/elements/labelWidthTransition.test.js`, `util/benchmark-legacy-force.test.js`, `util/legacyForceBenchmarkFixtures.test.js` and the proposed color cases.
  Expand brace lists to literal paths.
  Use the pinned reference for missing positions, coincident nodes, loops, pause, resume and pinned trajectories.
  The maintained A/A control requires exact state and the changed-theta control must differ.
  Exercise both historical import shapes, the migrated source and an unsupported shape.
  Repeat the `HEAD` comparison on the first authorized candidate commit containing the new imports.
  A diagnostic replay gives no performance verdict.
  For latency or memory claims follow [ADR 0003](../adr/0003-quiescent-benchmark-environment.md).
  Match browser and workload cohorts.
  Record idle admission, warmups, raw pairs, quantiles and retained memory.
  Corroborate any threshold breach.
  No new latency target is implied.
- **CHK-04 · Supplier and model.**
  Exercise `src/owlapiConsumerBoundary.architecture.test.js`, `src/app/js/controller/{canonicalVowlWorker,canonicalVowlWorkerCache,canonicalVowlWorkerResultOwnership,canonicalVowlDocumentSession,canonicalVowlSourceAcquisition}.test.js` and `packages/vowl/test/{localOwlOpening,compatibleLoading,owlLiveModel,owlCorpus,modelDisplayOrderKeys,unboundedLimits}.test.js` through the supported npm runner.
  Use independent model and source expectations, real parser and worker, and both local and imported documents.
  Check disabled imports, no unexpected fetch, encoding failures, original downloads and nonempty named graphs.
  Preserve single-model ownership, readmission, support and canonical bytes.
  Verify all seven bundled examples and actual current consumer/corpus identities.
  An import that loads in Node alone is insufficient.
  Repeat the [supplier comparison](#supplier-comparison).
  Review the frozen producer's supported entry points against its installed exports and imports.
  Compare the historical [declared Java surface](https://github.com/Hadden-Industries/owlapi/blob/05c6670294a1553ee45acf4756d5e7f9e7e87f01/docs/compatibility/java-api-surface.json) and [package boundary](https://github.com/Hadden-Industries/owlapi/blob/05c6670294a1553ee45acf4756d5e7f9e7e87f01/test/package-boundary.test.mjs) with their selected revisions.
  WebVOWL's positive export subset alone cannot prove the absence of an added reader.
  Fail the boundary check on a new JS-only XML export or an import reaching into installed internals.
- **CHK-05 · Language acceptance.**
  Run `packages/vowl/test/{scalars,conformance,admission,resourcePolling}.test.js` and the independent evidence from SLICE-005.
  Include cancellation before and during long private-use and variant sequences.
  The comparator must detect its own negative controls after uninstall.
  Keep the 101 lexical rejection cases and the existing JCS and RDFC oracles intact.
- **CHK-06 · Catalog and SVG.**
  Use `src/ontology-loading/{oasisXmlOntologyCatalog,ontologyCache,ontologyMaterializationClient,ontologySourceIdentity,ontologyCacheContract}.test.js` and the eight named XML consumers or their accepted successors.
  Preserve tests at the actual parser and DOM level.
  Test identical mappings with a duplicate diagnostic, conflicting duplicates, cycles, aborted bodies and malformed XML.
  Exercise depth and byte limits exactly at and beyond each boundary.
  Verify exact source and binding query order and child request count.
  Reparse exported diagrams and compare semantic geometry and text.
  Mock the external provider with a loopback fixture.
  Keep actual hashing, parsing, binding decisions and browser APIs.
  Run the same catalog bytes through the Node and browser consumers with no sibling checkout or parser global supplied.
  Verify whitespace versus CDATA, late failure before a queued child request and root depth numbering.
  Include a mutation that treats every text event as ordinary whitespace.
  A browser case deliberately omitted from the run must fail case reconciliation.
- **CHK-07 · Browser reachability.**
  Select the installed authorized runtime and isolated profiles.
  Use [UI graph qualification](../../util/qualify-ui-graph.mjs) with Playwright module, dev URL and evidence directory.
  Use [cache qualification](../../util/qualify-ontology-cache-browser.mjs) with module, engine, dev URL, evidence directory, OpenSSL and optional executable.
  Exercise Chromium, Firefox and WebKit for catalog parity.
  Run [production worker qualification](../../util/qualify-production-ontology-worker.mjs) against the final production directory and matching loopback dev server.
  Use the positional arguments above.
  Use [the canonical browser runner](../../util/qualify-canonical-browser.mjs) where applicable.
  These harnesses do not yet establish all new parity cases.
  Record proposed extensions, controlled responses and actual engine versions.
  Keep benchmark, browser and release claims distinct.
- **CHK-08 · Cumulative verification.**
  CI references are Node 26.14.0, npm 12.2.3 and Python 3.15.2.
  Local Node eligibility follows the installed tooling.
  Check the selected npm and Python minimums.
  Re-read `node util/runtimeTargets.mjs` and the [setup instructions](../../README.md) at the actual base.
  Match the required sibling corpus and documented materialization, not merely a folder named `dist`.
  Run `npm run check:corpus-storage` and `npm run test:vowl` where focused package evidence is needed.
  Complete `npm run check` or its witnessed equivalent without duplicating valid results.
  Confirm code and documentation quality, complete Jest and Python obligations, `npm run build` and both JSON layouts.
  Verify CI job selection, relevant [dependency checks](../dependency-graph-and-tests.md) and changed production output.
  `npm run check:docs` currently excludes `docs/plans/**`.
  Validate this plan separately.
  Confirm the hosted Ubuntu application job and cover the configured Windows and Ubuntu layout variants.
  A single local install cannot establish a cross-platform claim.
- **CHK-09 · Production and recovery.**
  Run `node util/check-production-budgets.mjs deploy` on a fresh isolated output from the actual candidate.
  Current ceilings are 680,000 entry bytes, 1,000,000 initial JavaScript bytes and 1,250,000 worker entry bytes.
  Record worker closure separately.
  Prior measurements were 674,040, 969,686 and 7,664 bytes respectively.
  The 1,532,173-byte worker closure is a different measurement.
  Verify complete output ownership and no stale or missing chunks at both bases.
  Exercise the [static build contract](../../packages/static-site-build/README.md) and the [supplier custody amendment](2026-11-30-webvowl-release-source-and-supplier-custody-amendment.md) against the accepted signed source and actual artifact before a release claim.
  A developer build or an unsigned CI fixture cannot authorize delivery.

### Evidence and repair

For each claim link base and candidate commits, changed inputs and hashes, runner versions and fixture identity.
Name the expected answer and source.
Record selected and completed cases, original exit and result, and final consumer observation.
Use the existing authorized evidence store.
Distinguish an attempted command, verified property, acceptance by the consuming job and release.
A reused receipt must cover the same inputs, environment, operation and verdict.
Reject a summary that hides a failed original or omits a required case.

- **Measure like for like.**
  For each lock count distinct names, external paths and installed paths per host.
  Separate full and production populations.
  For a graph record nodes, properties, groups, interactions completed and export size.
  For an ontology record roots, imports, bytes, statements and accepted or refused outcome.
  Count browser startup separately from per-case work.
  Compare matched inputs before and after, cold and repeated, on the same host and runtime.
  A faster trace with missing assertions, early cancellation or fewer accepted documents is ineligible.
  Treat noisy differences as inconclusive.
  Existing correctness and byte gates decide this batch.
- **Repair the observed failure.**
  Preserve the smallest failing stimulus, authentic predecessor and nearby permitted case.
  Distinguish a changed contract, wrong implementation, insensitive test, stale input and unavailable host.
  Predict what will change at the deciding reader.
  Make the smallest authorized correction.
  Reproduce the original failure on the old subject.
  Test the repair, its valid neighbor and the reversed order or warm restart before broad checks.
- **Stop on the same unexplained cause.**
  If the same defect recurs or both good and bad inputs still pass, stop expanding that fix.
  Recheck the owning boundary and oracle against both examples.
  Escalate only a genuine contract or authority change.
  Keep unrelated proof whose inputs remain valid.
  Repeat affected checks after the final formatter, generator, package or config writer.
  Reconcile the integrated result in 008.

### Checking this plan

The repository's [Markdown policy](../../.markdown-quality.json) excludes `docs/plans/**`.
A clean project result can select zero files.
In the inspected layout the parent directory has no Markdown Quality policy or profile.
From WebVOWL use the installed Markdown Quality 4.0.1 CLI on this one physical path.
Reconfirm those conditions and file identity before reuse.
No policy edit or installation is required.

```powershell
$cli = 'node_modules/@hadden-industries/markdown-quality/src/cli.js'
$plan = 'docs/plans/2026-12-13-webvowl-dependency-removal-implementation-plan.md'
$target = "webvowl/$plan"
node $cli inspect --root . --json -- $plan
node $cli inspect --root .. --json -- $target
node $cli format --dry-run --root .. --json -- $target
```

Inspect each result before continuing.
Record the project omission separately.
Require the independent selection to contain just `$target` with no omission.
Check input and proposed hashes, commands, literal values, headings, tables, links and confirmed meanings.
Only for a reviewed change on unchanged input use `node $cli format --write --root .. --json -- $target`.
Verify the sole written path and read back the predicted bytes.
Stop and reconcile on drift or a partial operation.

Run `node $cli check --strict --root .. --json -- $target` separately and repeat the dry run.
Require a completed check with zero warnings and errors.
Verify local paths, fragments and stable formatting.
Report the scope, digest and any omissions in the handoff.
Recheck after changes.
Never embed a self-referential final hash in the plan.

### Configuration impact foreseen for execution

No configuration changes are part of this planning task.
This inventory predicts the smallest settings to present for exact approval after selection.
Include version constraints, direct and transitive changes, pipeline effects and affected environments.
Specify the matching rollback.
The root owns shared versions. npm generates and verifies the lock.
Preserve unrelated work, native patching, Picomatch's publisher selection, package exports and browser targets.

| Slice                       | Predicted literal owners and settings                                                                                                                                                                                                                                                                                                                                                          | Effect and rollback unit                                                                                                                                                                                     |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 002–003                     | `package.json` remove `dependencies.d3`, declare the ten public component packages in DEC-002 plus `d3-scale` until 003, and `devDependencies.d3-force`. `package-lock.json` regenerated for those changes.                                                                                                                                                                                    | Fresh installs resolve directly owned components. Move sources, tests, force comparison metadata and lock together. Restore the last accepted coherent dependency set only through an authorized change.     |
| 004                         | `package.json` set `dependencies.owlapi` to the exact approved Git coordinate in DEC-003. Generate `package-lock.json` with `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`. Remove retired matchers in `vite.config.mjs` group `vendor-parser-rdfxml`. Drop the group when no active member remains. Preserve `overrides.owlapi`, `.npmrc` and workspace inheritance. | Loader and worker supplier identity changes. Requalify permitted exports, Git source and packed payload, indirect dependencies, notices and compiler inputs. A package version alone cannot restore the app. |
| 005                         | `packages/vowl/package.json` remove `devDependencies.bcp-47`, `package.json` remove its `patchedDependencies` entry, retire `patches/bcp-47@3.0.0.patch` and regenerate `package-lock.json`.                                                                                                                                                                                                   | Tests must prove independence first. Rollback includes the exact patch and pin if the former package is required again and still supported.                                                                  |
| 006–007                     | `package.json` remove `dependencies.@xmldom/xmldom`, regenerate `package-lock.json` and retire `vite.config.mjs` group `vendor-ontology-cache` only with its last importer. Reconcile `src/owlapiConsumerBoundary.architecture.test.js`, `src/productionBundle.integration.test.js` and `util/qualify-production-ontology-worker.mjs` with the observed boundary.                              | Keep cache code lazy and disabled-mode isolation enforced even when the vendor filename disappears. Restore the tested application, verification and bundle path as a unit.                                  |
| Browser proof and selection | For 006–007 review `.github/workflows/webvowl-ci.yml` and [the required result](#required-browser-result), including `util/ciEvidence.mjs`, `util/ciEvidenceCommand.mjs` and `util/selectCiChecks.mjs`. Change `.test-impact.json`, `.dependency-cruiser.json` or package scripts only for a demonstrated coverage gap.                                                                        | Keep enforcement, case selection and reuse compatible. Reverse the migration with its predecessor tests and gate together. Preserve unrelated Node and static-builder behavior.                              |

## 9. Integration, recovery and release

- **Parallelism.**
  Read-only inventory, fixture design and licensing checks may overlap.
  Once selected, A implementation and B supplier investigation can proceed independently.
  Serialize root manifest, Vite, notice, package and lock changes.
  Coordinate the shared renderer and XML test owners.
  Rebase the evidence on the actual integrated head after a common input changes.
- **Data and migration.**
  Keep profiles, language policy, IRI spelling, source keys, document bytes and persistent schemas unchanged.
  No backfill is planned.
  Keep canonical files, live checkpoints, local downloads, share links and cache contract records usable.
  Compare signed-input and candidate artifact identities separately.
  If a reader would require a data migration, stop before adoption and reopen scope and recovery.
- **Interruption.**
  A cancelled operation must leave the accepted document intact.
  An interrupted install, generator or build is unqualified.
  Identify its producer, isolate partial outputs and retain the failure.
  Resume from a clean approved install of the same inputs.
  Do not reuse stale receipts.
  Never splice an old worker or vendor chunk into a new release.
  Use the existing ownership manifest and verified candidate, including the static builder's separate dependencies.
- **Rollout.**
  The release owner observes isolated installs, focused and full checks, then production-equivalent loopback.
  Use an authorized preview if selected.
  Capture candidate and previous release identities, licenses, browser versions, results and residual risks.
  An independent verifier checks the actual deployable package and applicable security and rights dispositions.
  Release approval, deployment and observation remain separate actions.
  On a lost promotion reply inspect the destination, release identity, served index and worker closure before retry.
  An already accepted candidate needs observation only.
  A partial or unknown destination remains held.
  Do not blindly repeat promotion.
- **Stop and recover.**
  Hold on a target hit, supplier drift, missing peer, approval gap or unverified test migration.
  Also hold on changed semantics, unsupported browsers, wrong destinations or digests and cancellation leaks.
  A budget failure or unmatched asset also blocks delivery.
  On a served regression the release owner stops promotion.
  Use the complete predecessor only when independently verified, compatible, permitted and tested.
  Otherwise isolate the affected feature or hold delivery and qualify a forward fix.
  Notify affected operators if exports require regeneration.
  No automatic rollback or guarantee of recalling downloaded files.
- **Acceptance and evidence.**
  At promotion and after the first deployment cache refresh, check acquisition at both bases and worker readiness.
  The release observer tests one local and one controlled remote load, selection, zoom, labels and export.
  Compare anonymous counts of failures and existing diagnostics only where available.
  Any unexplained difference reopens the owning slice.
  Use the authorized store for each revision.
  Keep commands, environment, outcomes, hashes, notices, review and recovery evidence.
  Preserve failed attempts.
  Recycle only verified task-owned scratch after producers finish.
  Record survivors and reassess at the next dependency or browser-support refresh.

### Open evidence and automatic branches

| Observation still needed                                     | Cheapest discriminating evidence                                                                                                                                                   | Consequence                                                                                                                                                      |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does the full graph match the estimate?                      | Resolve both clean populations, inspect independent build tools, run negative controls and compare actual compiler inputs.                                                         | Reconcile every additional parent. Keep unaffected work moving. Missing attribution holds the affected set.                                                      |
| Can D3 submodules reproduce all support tools?               | Real browser transition/interrupt plus legacy A/A and a known different parameter before broad tests.                                                                              | Correct the direct imports or test loaders. If a required independent reference would disappear, retain it and revise scope.                                     |
| Can a clean consumer load the selected Git commit?           | Verify the full SHA, compare a clean local pack, then fetch the same immutable Git coordinate with an empty disposable cache and exercise one local-file-to-worker-to-export path. | If unreachable, hold integration of 004, 005 and 007. Continue A and independent XML experiments. A push to the supplier repository requires separate authority. |
| Does the selected supplier preserve both mapping strategies? | Use A and its domain-free neighbor, then the dual-role worker case and its imported document.                                                                                      | Separate a supplier divergence from a lost caller option. Keep the existing package until the selected candidate satisfies both contracts.                       |
| Is XML support equivalent under the agreed host boundary?    | Test the first-party catalog reader without a DOM, a browser SVG round trip and a missing-browser control on a clean agent.                                                        | Only an equivalent route proceeds. A Java API change, new accepted-input restriction, browser-support change or broader prerequisite returns to the owner.       |
| Can the checkout verify immutable evidence?                  | Compare current bytes with the pinned references and the parent of `896c6346` before the qualification run.                                                                        | Keep the failure visible. No baseline edit, repin or silent waiver. Obtain a separately authorized disposition before a complete green claim.                    |

**Completion decision.**
The integration owner reports each target as removed, retained or unverified against the accepted populations.
Record coverage and outstanding decisions with the handoff.
Ordinary and specialist reviews must reconcile behavior, the delivered inventory and the demonstrated recovery path.
A smaller installation cannot compensate for lost semantics or missing evidence.
