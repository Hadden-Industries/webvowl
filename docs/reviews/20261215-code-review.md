# WebVOWL whole-repository code review

Run: 2026-12-15, one serial Claude (Opus 5.5) session with no subagents, per the owner's standing rule.
Mode: review only.
No source, test, configuration or workflow file was changed; this file is the review's only write to the repository.
Status: review record.
Its recommendations are proposals, and none has been implemented.
Citations: source citations are relative links, and line numbers refer to HEAD `c9a430a4` on `fix/ci`, which is in sync with `origin/fix/ci` and not merged to `main`.
Location: written directly to `docs/reviews/20261215-code-review.md` at the owner's request.
Pre-existing working-tree changes (`skills-lock.json`, `tools/repository-skills.pyz` and the untracked `docs/plans/2026-12-13-webvowl-dependency-removal-implementation-plan.md`) were not review inputs and were not touched.
Reproductions were run from a scratch directory outside the repository; their essential code is in the evidence log (section 7), so this record stands alone.
Verification: the `verification-before-completion` skill was not available in this session, so its rule was applied by hand: every finding below carries the evidence that was actually run, and anything only traced says so.
Earlier reviews: [architecture assessment](20261020-architecture-assessment.md), [performance review](20261020-performance-review.md) and [UI design review](20261020-ui-design-review.md); the [defensive audit remediation plan](../plans/2026-11-29-webvowl-defensive-audit-remediation-implementation-plan.md) covered the November audit.
This review does not repeat their findings.

## 1. Summary

**Verdict: the codebase is careful and well defended; fix the red test suites before the branch goes to a pull request.**
ESLint reports no issues.
The full Jest suite passes 236 of 239 suites and 11,294 of 11,296 tests.
The three failing suites are explained below; two are a real regression on this branch and one is a test time budget.

Eight findings survived verification.
None is a security vulnerability.
One is medium, two are low-medium, four are low and one is very low.

| ID | Severity | Finding | Evidence | Where |
| --- | --- | --- | --- | --- |
| R1 | Medium | Two conformance suites fail at HEAD because commit `896c6346` reformatted pinned READMEs without re-pinning them; CI's documentation classifier would not have run those suites for a Markdown-only change | \[E] | [`provenance-index.json:443-444`](../../packages/vowl/conformance/supplemental/field-contract/provenance-index.json#L443-L444), [`selectCiChecks.mjs:9-14`](../../util/selectCiChecks.mjs#L9-L14) |
| R2 | Low-medium | The cache client abandons a pending materialization when `Retry-After` is absent, unparseable or a past date, instead of the planned backoff | \[E] | [`ontologyMaterializationClient.js:288-301`](../../src/ontology-loading/ontologyMaterializationClient.js#L288-L301) |
| R3 | Low-medium | A fetched ontology whose URL ends in a non-UTF-8 or bare `%` escape fails to load, because an unused file name is decoded after the download | \[E] | [`importResolver.js:73-76`](../../src/app/js/controller/importResolver.js#L73-L76) |
| R4 | Low | A failure in post-load cache observation rejects a load that has already been committed and published as ready | \[T] | [`canonicalWebVowlController.js:1189-1212`](../../src/app/js/controller/canonicalWebVowlController.js#L1189-L1212) |
| R5 | Low | SVG export is not well-formed XML when a label contains a C0 control character, which the OWL ingress admits | \[C] | [`svgSerializer.js:331-333`](../../src/app/js/controller/svgSerializer.js#L331-L333) |
| R6 | Low | A horizontal wheel or Shift+wheel gesture snaps the navigation bar back to its start | \[E] | [`navigationMenu.js:228-240`](../../src/app/js/menu/navigationMenu.js#L228-L240) |
| R7 | Low | `util/zip.test.js` exceeds Jest's default 5 s timeout on this Windows machine | \[E] | [`zip.test.js:108-112`](../../util/zip.test.js#L108-L112) |
| R8 | Very low | A result field literally named `__proto__` is silently dropped from agent tool results | \[T] | [`webMcpToolContracts.js:1446-1456`](../../src/app/js/webmcp/webMcpToolContracts.js#L1446-L1456) |

### 1.1 Where the findings sit

```mermaid
flowchart LR
  subgraph page["Browser page"]
    UI["Human UI<br/>menus, sidebars, dialogs"]
    MCP["WebMCP tools"]
    CTRL["Controller"]
    ACQ["Source acquisition<br/>and import resolver"]
    CC["Cache client"]
    REN["Renderer adapter<br/>and internals"]
    EXP["SVG and TikZ export"]
  end
  subgraph worker["Worker"]
    VOWL["vowl package<br/>OWL to canonical model"]
  end
  PROV["Cache provider"]
  CI["Tests and CI"]
  UI --> CTRL
  MCP --> CTRL
  CTRL --> ACQ
  ACQ --> CC
  CC --> PROV
  CTRL --> VOWL
  CTRL --> REN
  REN --> EXP
  R1(["R1 pinned README drift"]) -.-> CI
  R7(["R7 5 s test budget"]) -.-> CI
  R2(["R2 Retry-After fallback"]) -.-> CC
  R3(["R3 URIError on file name"]) -.-> ACQ
  R4(["R4 post-commit rejection"]) -.-> CTRL
  R5(["R5 control characters"]) -.-> EXP
  R6(["R6 wheel reset"]) -.-> UI
  R8(["R8 __proto__ field"]) -.-> MCP
```

## 2. Scope, method and evidence classes

### 2.1 Evidence classes

- **\[E] Executed:** a reproduction, test run or browser evaluation produced the stated behaviour at HEAD `c9a430a4`.
- **\[C] Composed:** each link in the chain was executed separately, but not the whole user path end to end.
- **\[T] Traced:** reasoned from the cited code without execution; the proposed test would confirm or refute it.
- **\[S] Specification:** follows from a cited external specification.

### 2.2 What was reviewed, and how deeply

The repository holds about 117,000 lines of production JavaScript and about 83,000 lines of tests.
One serial reviewer cannot read every line at equal depth, so the review combined full reads of the riskiest modules, diff reviews of the newest code, and whole-repository sweeps for defect classes.

| Area | Production size | Depth |
| --- | --- | --- |
| `packages/vowl` | about 12,500 lines | Read in full: the three modules that replaced runtime dependencies in `c9a430a4`, `index.js`, `editing.js`, `owl/loading.js`, `owl/localBase.js` and `owl/exportRdf.js`. Read the migration entry and legacy schema. Swept the OWL conversion modules for first-match resolution. Behaviour is otherwise covered by the conformance corpus. |
| `src/ontology-loading` | about 1,700 authored lines, plus 24,000 generated | All authored modules read except `owlMappingDefinitions.js`; `ontologyResolutionEvidence.js` read at its identity checks. The Ajv-generated validator was not reviewed. |
| `src/app/js/controller` | about 15,000 lines | Read: controller, operation lifecycle, worker client, source acquisition, import resolver, editor command orchestration and deletion, prefix and IRI commands, node ordering, the December inspector and search diffs, TikZ serializer, SVG serializer at its serialization path, share-link parsing. Document session read at its target, read-model and view paths. |
| `src/app/js/webmcp` | about 2,600 lines | Adapter in full; input normalizers and result projection. |
| `src/app/js/ui`, `menu` and top-level modules | about 9,000 lines | Sinks, timers and listeners swept; navigation menu, search menu diff, ontology chooser and loading presenter read at their lifecycle code. |
| `src/webvowl/js` | about 16,800 lines | Renderer internals read at setup, viewport, arrangement, drag, load and editing operations (about 1,800 of 5,500 lines); packed force kernel and initial tree layout in full; adapter binding-index diffs; inline label editing. The rest was swept. |
| `src/shared/js` | about 3,000 lines | Pick-and-pin and fixed-position functions read; swept otherwise. |
| `util`, `packages/static-site-build`, `.github` | about 25,500 lines | Read: CI workflow, CI evidence reuse, CI scope classifier, generated-asset cleanup, Python launcher and target, development setup, npm installer, signed-source materialization. Swept otherwise. |

### 2.3 Executed checks

- ESLint over `src/`, `util/`, `packages/vowl/src/`, `packages/vowl/test/` and `packages/vowl/scripts/`: no issues.
- The full Jest suite with `--ci` against the sibling corpus at `../universal-ontology/dist`: results in section 7.
- Targeted Node reproductions for R2, R3 and R5, run from a scratch directory against the repository modules.
- Browser evaluation for R5 and R6 through the existing `webvowl-dev` launch configuration, reading page state with script evaluation only; no screenshots were taken.

### 2.4 Defect-class sweeps

Each sweep was a whole-repository search over production code, followed by reading every hit.

| Class | Result |
| --- | --- |
| HTML injection sinks (`innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `srcdoc`) | Every write uses a constant string. |
| Script and navigation sinks (`eval`, `new Function`, `href` assignment, `window.open`, message handlers) | Link targets pass scheme allowlists; worker messaging checks request context. |
| Unguarded `decodeURIComponent` | One unguarded call (R3); two other call sites are guarded. |
| Wheel handlers | One defective handler (R6); the numeric range control already handles `deltaY === 0` correctly. |
| Computed-key record assignment from foreign data | One instance (R8). |
| Argument spreads into `Math.max`, `Math.min` and `push` | All bounded by small, per-element arrays. |
| `indexOf(...) > 0`, radix-less `parseInt`, comparator-less numeric sorts | No harmful instance. |
| First-match or document-order resolution in OWL conversion | No instance found by search; the hits are tuple positions in RDF export. |
| Timers and listeners without disposal | UI modules register through lifecycle signals or listener lists and clear their timers on disposal. |

### 2.5 Limits

- R4 and R5 were not exercised end to end through the user interface.
- The `fix/ci` branch has no pull request, so no hosted CI result exists for this HEAD.
- About two thirds of the legacy renderer internals, most element classes and most UI dialogs were swept rather than read line by line.
- The vowl conversion internals were not re-derived against the OWL 2 and VOWL specifications; the conformance corpus remains their behavioural oracle.

## 3. Findings

### R1 · Medium · Pinned conformance READMEs drifted, and CI would not catch a Markdown-only recurrence \[E]

**Observation.**
Commit `896c6346` (2026-12-09, "Format maintained docs and exclude six from checks") reformatted `packages/vowl/conformance/supplemental/field-contract/README.md` and `packages/vowl/conformance/supplemental/owl-mapping/README.md`.
Both files are members of the frozen conformance corpus.
Their SHA-256 pins in [`field-contract/provenance-index.json:443-444`](../../packages/vowl/conformance/supplemental/field-contract/provenance-index.json#L443-L444) and [`owl-mapping/provenance-index.json:80-81`](../../packages/vowl/conformance/supplemental/owl-mapping/provenance-index.json#L80-L81) still hold the bytes from before that commit.
The pinned byte lengths still match, so only the hashes reveal the change.

**Evidence.**
The pinned hashes equal `git show 896c6346^:<path> | sha256sum` for both files, and the working-tree bytes equal the HEAD blobs.
[`corpusProvenance.test.js`](../../packages/vowl/test/corpusProvenance.test.js) fails at [`independentCorpus.js:48-52`](../../packages/vowl/test/independentCorpus.js#L48-L52) with "Frozen artifact changed: supplemental/field-contract/README.md".
[`owlCorpus.test.js`](../../packages/vowl/test/owlCorpus.test.js) fails to run at [`support.mjs:64`](../../packages/vowl/conformance/supplemental/owl-mapping/support.mjs#L64).
Both failures are deterministic.

**Why CI has not reported it.**
The workflow runs only for pull requests, pushes to `main` and manual dispatch ([`webvowl-ci.yml:2-6`](../../.github/workflows/webvowl-ci.yml#L2-L6)), and `fix/ci` has no pull request.
A pull request containing `896c6346` would run the full suite, because that commit also changed `package.json`.
A future change limited to such a README would not: [`isDocumentation`](../../util/selectCiChecks.mjs#L9-L14) classifies every `packages/vowl/**/*.md` path as documentation, including pinned conformance members.
The always-run corpus storage check passes at this HEAD, so it does not cover these pins either.

**Impact.**
The branch cannot merge with green checks as it stands.
The classifier gap would let a later Markdown-only edit of a frozen corpus member reach `main` with every check green.

**Suggested direction.**
Restore both READMEs to their pinned bytes, because the corpus identity test treats them as frozen artifacts.
If the owner prefers the reformatted text, re-pin both entries in the same change instead.
To prevent a recurrence, treat `packages/vowl/conformance/**` as test input in the CI scope classifier and exclude it from Markdown formatting.
Both are CI or tool configuration changes, so they need the owner's explicit approval under `AGENTS.md`.
A classifier test should assert that a change limited to a pinned conformance README selects full checks.

### R2 · Low-medium · Pending materialization is abandoned without a usable `Retry-After` \[E]

**Observation.**
[`retryDelay`](../../src/ontology-loading/ontologyMaterializationClient.js#L65-L72) returns `undefined` when the header is absent, `NaN` for text that is neither digits nor a date, and a negative number for an HTTP date in the past.
The polling loop calls it without a fallback, so `Math.max(undefined, ...)` yields `NaN`, and the guard at [`:295-297`](../../src/ontology-loading/ontologyMaterializationClient.js#L295-L297) throws `CACHE_PENDING` before the first poll.
This finding concerns only that status-polling loop.
The single artifact retry at [`:160-172`](../../src/ontology-loading/ontologyMaterializationClient.js#L160-L172) passes a fallback for an absent header and deliberately refuses an unusable hint, which [a test pins](../../src/ontology-loading/ontologyMaterializationClient.test.js#L782-L800).

**Authority.**
The cache plan ([`validated-ontology-materialization-cache-implementation-plan.md:514-515`](../plans/validated-ontology-materialization-cache-implementation-plan.md#L514-L515)) specifies "valid `Retry-After`, otherwise 1/2/4/8 seconds with ±20% jitter and an 8-second ceiling".
RFC 9110 §10.2.3 allows `Retry-After` as an HTTP date, and clock skew can make a valid date appear to be in the past.

**Evidence.**
With the protocol fixtures and a substitute transport, `materialize` resolves after one poll when the header is `0`.
It rejects with `CACHE_PENDING` after zero polls when the header is absent, `soon`, or `Wed, 21 Oct 2015 07:28:00 GMT`.
All eight pending-response cases in [`ontologyMaterializationClient.test.js`](../../src/ontology-loading/ontologyMaterializationClient.test.js#L1114-L1121) send a numeric `Retry-After` of 0 or 2 seconds, so the fallback path is untested.

**Impact.**
If the provider, or a CDN in front of it, omits or rewrites the header, every first-time remote load that needs materialization fails at once with a pending error, although the provider is working.

**Suggested direction.**
Implement the plan's fallback schedule for missing or unparseable values, treat a past date as zero, and keep the overall deadline.
Alternatively, if the provider contract now makes the header mandatory, record that decision and update the plan.
Tests should cover an absent header, an unparseable header and a past date, each reaching the ready response.

### R3 · Low-medium · URL file-name decoding aborts an otherwise successful fetch \[E]

**Observation.**
[`fileNameFromUrl`](../../src/app/js/controller/importResolver.js#L73-L76) calls `decodeURIComponent` without a guard.
It runs after the bytes have been read, at [`importResolver.js:226-232`](../../src/app/js/controller/importResolver.js#L226-L232) and again on the text path at line 237.
A final URL whose last segment contains a non-UTF-8 escape such as `caf%E9.ttl`, or a bare `%`, throws `URIError: URI malformed`.
No production caller reads the resulting `fileName`; only [`importResolver.test.js:24`](../../src/app/js/controller/importResolver.test.js#L24) asserts it.

**Evidence.**
`loadBytes` returned bytes for `onto.ttl` and `caf%C3%A9.ttl` and threw `URIError` for `caf%E9.ttl` and `100%.ttl`.
Through the cached acquisition path the error is not a `MissingImportError`, so [`cachedOntologySourceAcquisition.js:136-154`](../../src/ontology-loading/cachedOntologySourceAcquisition.js#L136-L154) rethrows it, and the root or import load fails.

**Sibling sweep.**
[`loadingModule.js:169-186`](../../src/app/js/loadingModule.js#L169-L186) decodes inside the caller's `try` and reports an input error, and [`annotations.js:7-23`](../../packages/vowl/src/migrate/annotations.js#L7-L23) catches its own failure; this is the only unguarded call.

**Impact.**
Documents published under Latin-1 escaped file names, still found on older servers, cannot be opened by URL or as imports.

**Suggested direction.**
Return the undecoded segment, or `undefined`, when decoding fails, or remove the unused `fileName` from the `loadBytes` result.
A resolver test should load `caf%E9.ttl` and `100%.ttl` and receive their bytes.

### R4 · Low · Post-commit cache observation can reject a committed load \[T]

**Observation.**
`loadOntology` releases its ticket and publishes the ready state at [`canonicalWebVowlController.js:1140-1187`](../../src/app/js/controller/canonicalWebVowlController.js#L1140-L1187), then awaits `acquisition.observeCache` inside the same `try` ([`:1189-1212`](../../src/app/js/controller/canonicalWebVowlController.js#L1189-L1212)).
If that await rejects, the `catch` at [`:1214-1245`](../../src/app/js/controller/canonicalWebVowlController.js#L1214-L1245) skips its state restoration, because the ticket is no longer current, and rethrows.
[`observeCache`](../../src/app/js/controller/canonicalVowlSourceAcquisition.js#L172-L196) lazily imports its observation module, so a failed chunk load rejects it.
That is plausible after a deployment that mirrors the prefix exclusively and deletes superseded chunks while a page is open.

**Impact.**
The graph is loaded and the state reads ready, yet [`directInputModule.js:74-83`](../../src/app/js/directInputModule.js#L74-L83) reports a failure and keeps the paste panel open.
[`loadRemoteSource`](../../src/app/js/loadingModule.js#L285-L300) skips the initial presentation step, and an agent's `load_ontology` call reports failure.

**Suggested direction.**
Treat cache observation as best-effort work after the commit: catch its failure, dispose any partial observation, and publish a bounded warning instead of rejecting.
A controller test should make `observeCache` reject after a successful load and expect `loadOntology` to resolve with the ready state.

### R5 · Low · SVG export emits XML 1.0-illegal control characters \[C]

**Observation.**
The ingress admits C0 control characters in literal values: [`prohibitedScalar`](../../packages/vowl/src/snapshot.js#L9-L16) rejects only surrogates and noncharacters.
The renderer draws labels as text nodes, and the export serializes them with `XMLSerializer` ([`svgSerializer.js:331-333`](../../src/app/js/controller/svgSerializer.js#L331-L333)), which does not enforce well-formedness.
No code between the model and the serializer replaces such characters.

**Evidence.**
`openOwl` admitted a Turtle `rdfs:label "Bell\u0007Class"` and kept the U+0007 in the label's lexical form.
In Chrome 156, serializing an SVG `<text>` containing U+0001 produced the raw character, and re-parsing it as `image/svg+xml` yielded a `parsererror`.

**Impact.**
An ontology with such a label exports an SVG that XML tools and SVG editors refuse to open, while the in-page drawing looks normal.
The TikZ exporter passes the same characters through [`escapeTexText`](../../src/app/js/controller/tikzSerializer.js#L11-L28) unchanged; how TeX treats them depends on the engine and was not tested.

**Suggested direction.**
Decide the policy at the export boundary: replace XML-illegal characters in drawn text, for example with U+FFFD, and keep the semantic model unchanged.
An export test should parse the SVG of a drawing whose label contains U+0007 with an XML parser.

### R6 · Low · Horizontal wheel gestures reset the navigation bar \[E]

**Observation.**
The wheel handler at [`navigationMenu.js:228-240`](../../src/app/js/menu/navigationMenu.js#L228-L240) assigns `offset` only when `deltaY` is negative or positive.
For Shift+wheel in Chromium and horizontal trackpad swipes, `deltaY` is zero, so `scrollLeft += undefined` assigns `NaN`, which the CSSOM View `scrollLeft` setter normalizes to zero.

**Evidence.**
In the running application at a 560 × 900 viewport, `#menuElementContainer` scrolled to 30, then received a `WheelEvent` with `deltaX: 40, deltaY: 0`, and read 0 afterwards.
A `deltaY: -100` event moved it to its maximum of 44.

**Sibling sweep.**
[`numericRangeControl.js:27-44`](../../src/app/js/ui/numericRangeControl.js#L27-L44) already returns early when `deltaY === 0`; no other wheel handler has the defect.

**Impact.**
On narrow windows, a reader trying to scroll the menu bar sideways is thrown back to its first item.
Wheel-up also scrolls right, the reverse of the Shift+wheel convention, which is a separate presentation choice.

**Suggested direction.**
Return early when `deltaY` is zero, as the range control does, or scroll by the dominant axis.
A navigation menu test should dispatch a `deltaY: 0` wheel event and expect the scroll position to be preserved or advanced.

### R7 · Low · A packaging test exceeds Jest's default timeout on Windows \[E]

**Observation.**
"packages the earlier selection after a competing build and preserves the prior archive on mismatch" ([`zip.test.js:108-112`](../../util/zip.test.js#L108-L112)) spawns several Node packaging runs, each with an independent Python readback, under Jest's default 5,000 ms budget.

**Evidence.**
It timed out in the full run and again when run alone, at about 6.3 s for the suite.
With `--testTimeout=60000`, both tests in the file passed and the suite took 7.5 s.

**Impact.**
The full suite is red on this development machine for a reason unrelated to behaviour, which hides real failures among expected ones.

**Suggested direction.**
Give the test an explicit timeout that reflects its child-process work, consistent with the suite's other process-spawning tests.

### R8 · Very low · A `__proto__` field is dropped from agent results \[T]

**Observation.**
[`projectedJsonValue`](../../src/app/js/webmcp/webMcpToolContracts.js#L1446-L1456) builds each projected record with `projectedRecord[fieldName] = value`.
For a field named `__proto__`, that assignment sets the record's prototype instead of creating a property, so `JSON.stringify` omits the field.
No global prototype is affected.
No current controller result is known to carry such a key; ontology-derived maps keyed by local names could in principle.

**Suggested direction.**
Create the projected record with a null prototype or `Object.defineProperty`, as `withTruncatedText` already does through `Object.fromEntries`.

## 4. Areas checked and found sound

These are recorded so that a later reader knows what was examined, not only what failed.

- **Dependency replacements in `c9a430a4`.**
  [`jsonCanonicalization.js`](../../packages/vowl/src/jsonCanonicalization.js) follows RFC 8785: keys sorted by UTF-16 code units, ECMAScript number spelling, and lone surrogates rejected in keys and values.
  It throws on `undefined` where the removed `canonicalize` package skipped it; [a test pins that refusal](../../packages/vowl/test/jsonCanonicalization.test.js#L50-L63), and its callers pass parsed cache records or admitted model data.
  [`languageTag.js`](../../packages/vowl/src/languageTag.js) matches the RFC 5646 grammar, including extlang limits, singleton uniqueness and private use, and non-Unicode `/i` keeps it ASCII-only.
  [`lexicalJson.js`](../../packages/vowl/src/lexicalJson.js) parses with an explicit frame stack, rejects decoded duplicate names, surrogates and a BOM, and preserves the cache path's previous behaviour.
- **December performance refactors.**
  [`canonicalNodeOrdering.js:96-233`](../../src/app/js/controller/canonicalNodeOrdering.js#L96-L233): sift-up-only heaps are valid because priorities only rise, and the singleton fast path equals the previous key order.
  [`initialTreeLayout.js:19-140`](../../src/webvowl/js/runtime/initialTreeLayout.js#L19-L140): cached perimeters recheck occupancy, keep perimeter tie order, and handle zero-clearance reuse.
  The inspector's per-kind indexes and the search menu's six-group limit preserve results, because reference keys include the element kind.
- **Operation lifecycle.**
  [`controllerOperationLifecycle.js:55-98`](../../src/app/js/controller/controllerOperationLifecycle.js#L55-L98) lets edits coexist and supersedes views and captures as documented; load admission is rechecked after accessor-running snapshots.
- **Worker transport.**
  [`canonicalVowlWorkerClient.js`](../../src/app/js/controller/canonicalVowlWorkerClient.js) settles once, re-checks abort and deadline before caching, transfers only owned buffers, and measures checkpoint payloads before cloning.
- **Ontology cache and catalog.**
  [`oasisXmlOntologyCatalog.js`](../../src/ontology-loading/oasisXmlOntologyCatalog.js) rejects DOCTYPE, entity and processing-instruction markup before parsing, bounds bytes and markup, and confines every reference to the provider origin and paths.
  The materialization client verifies artifact length and digest and confines response URLs to the provider.
- **Agent boundary.**
  [`webMcpToolContracts.js:776-895`](../../src/app/js/webmcp/webMcpToolContracts.js#L776-L895) closes field sets, bounds strings and accepts only credential-free HTTP(S) locations; the adapter registers only in a top-level page and retires on failure.
- **Exports.**
  [`tikzSerializer.js:11-28`](../../src/app/js/controller/tikzSerializer.js#L11-L28) escapes all ten TeX special characters and validates colours; no ontology text reaches TeX comments.
  [`exportRdf.js:25-38`](../../packages/vowl/src/owl/exportRdf.js#L25-L38) escapes IRIs with `UCHAR`, and JSON string escaping is valid Turtle string escaping.
- **Editing.**
  Deletion confirmation lists the records the package actually retires, not only the proposal ([`canonicalVowlEditorCommands.js:1263-1303`](../../src/app/js/controller/canonicalVowlEditorCommands.js#L1263-L1303)), and edits re-check the document revision after any confirmation.
- **Renderer numerics.**
  [`legacyPackedForceKernel.js:95-234`](../../src/webvowl/js/runtime/legacyPackedForceKernel.js#L95-L234) reproduces D3 v3.5.17's quadtree insertion, charge accumulation, Barnes–Hut repulsion and depth-first visit order.
- **Release and CI tooling.**
  [`ciEvidence.mjs:246-347`](../../util/ciEvidence.mjs#L246-L347) reuses PR evidence only when tree, parents and workflow blob are equal and the job inventory is complete.
  [`generatedAssetCleanup.mjs:42-60`](../../util/generatedAssetCleanup.mjs#L42-L60) and its [deletion loop](../../util/generatedAssetCleanup.mjs#L541-L557) refuse unsafe names, redirected components and modified files.
  [`signed-source.mjs:121-174`](../../packages/static-site-build/signed-source.mjs#L121-L174) hash-verifies each streamed Git object, and [`:249-293`](../../packages/static-site-build/signed-source.mjs#L249-L293) refuses symlinks, submodules and colliding or reserved names.
  The workflow pins actions by commit, withholds credentials from checkouts and installs with `--ignore-scripts`.

## 5. Residual risk and work not done

- Run R4's and R5's proposed tests through the real composition before relying on the traced and composed evidence.
- Open the pull request for `fix/ci` after R1 is resolved, so that hosted checks confirm the Linux behaviour of R7.
- The remainder of the legacy renderer internals, the property and node element classes and the editor dialogs deserve a line-by-line pass; they carry most of the repository's remaining TODO comments.
- A specification-level re-derivation of the OWL-to-VOWL mapping was outside this review; the conformance corpus is its current oracle.

## 6. Owner decisions surfaced

1. R1: restore the two READMEs to their pinned bytes, or re-pin them to the reformatted text.
2. R1: whether to change the CI scope classifier and Markdown tooling scope for `packages/vowl/conformance/**`; both are configuration changes that need explicit approval.
3. R2: whether the provider contract makes `Retry-After` mandatory; if so, the plan's fallback rule should be retired explicitly rather than implemented.

## 7. Evidence log

Environment: Windows 11 Pro, Node.js v26.15.0, Chrome 156 in the Claude Browser pane, sibling corpus present at `../universal-ontology/dist`.

### 7.1 Static analysis

```text
npx eslint src/ util/ packages/vowl/src/ packages/vowl/test/ packages/vowl/scripts/
ESLint: No issues found
```

### 7.2 Full Jest suite

```text
npm test -- --ci
FAIL packages/vowl/test/corpusProvenance.test.js
  Frozen artifact changed: supplemental/field-contract/README.md
FAIL packages/vowl/test/owlCorpus.test.js
  Test suite failed to run: supplemental/owl-mapping/README.md (hash mismatch)
FAIL util/zip.test.js
  Exceeded timeout of 5000 ms for a test.
Test Suites: 3 failed, 236 passed, 239 total
Tests:       2 failed, 11294 passed, 11296 total
Time:        251.944 s
```

### 7.3 R1 pins

```text
git show 896c6346^:packages/vowl/conformance/supplemental/field-contract/README.md | sha256sum
ab10907fe603fbff1c91eeacee421757594e3004fa485537fed90d198be46de5   (pinned value)
sha256sum packages/vowl/conformance/supplemental/field-contract/README.md
8adb1c9f632a410760bc5fa32b0b3f28db4a289b890396a6537d95321290a1dc   (HEAD blob, LF, 6090 bytes)
git show 896c6346^:packages/vowl/conformance/supplemental/owl-mapping/README.md | sha256sum
6d61a18434b0289e4f214ba95fc9d9db2c0bc15c3d31a98617e9bd72c9d758a5   (pinned value)
sha256sum packages/vowl/conformance/supplemental/owl-mapping/README.md
1f38ace75dd947720eb93d8e480f78f6c4e57f131faff956664dfe0ddffc4805   (HEAD blob, LF, 5232 bytes)

node packages/vowl/scripts/verify-corpus-storage.mjs
{"artifacts":7227,"bundles":64,"looseCopies":0}   exit 0

isDocumentation("packages/vowl/conformance/supplemental/field-contract/README.md") === true
isDocumentation("packages/vowl/conformance/supplemental/owl-mapping/README.md") === true

git status -sb      ## fix/ci...origin/fix/ci
gh pr list --head fix/ci --state all      []
```

### 7.4 R7 timing

```text
jest --ci --runInBand util/zip.test.js
FAIL util/zip.test.js (6.292 s)  Exceeded timeout of 5000 ms for a test.
jest --ci --runInBand --testTimeout=60000 util/zip.test.js
Tests: 2 passed, 2 total   Time: 7.504 s
```

### 7.5 R2 reproduction

The script builds a `createOntologyMaterializationClient` over the repository's protocol fixtures, with a substitute `fetchImpl` that answers the materialization `POST` with `202`, the pending fixture and the stated headers, and answers the status poll with the artifact.

```text
Retry-After: 0        -> resolved documentIri=https://origin.example.test/v1/root.ttl polls=1
Retry-After absent    -> rejected code=CACHE_PENDING polls=0
Retry-After invalid   -> rejected code=CACHE_PENDING polls=0
Retry-After past date -> rejected code=CACHE_PENDING polls=0
```

<details>
<summary>R2 reproduction script</summary>

```js
// node repro-retry-after.mjs <repo-root>
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const repo = process.argv[2];
const { createOntologyMaterializationClient } = await import(
  pathToFileURL(
    path.join(repo, "src/ontology-loading/ontologyMaterializationClient.js"),
  ).href
);
const fixtures = JSON.parse(
  readFileSync(
    path.join(
      repo,
      "src/ontology-loading/contracts/fixtures/protocol-cases.v1.json",
    ),
  ),
);
const example = (id) =>
  structuredClone(
    [...fixtures.schemaExamples, ...fixtures.semanticExamples].find(
      (entry) => entry.id === id,
    ).value,
  );
const source = example("A-resolution").requestedDocumentIri;
const encoder = new TextEncoder();

function run(pendingHeaders) {
  const pointer = example("source-current");
  const resolution = example("A-resolution");
  const records = new Map([
    [pointer.currentBinding.resolutionIri, resolution],
    [pointer.currentBinding.versionIri, example("A-version")],
    [pointer.currentBinding.validationIri, example("A-validation")],
    [resolution.loaderPolicyIri, example("loader-policy")],
  ]);
  const pending = example("pending-materialization");
  const response = (value, url, status = 200, headers = {}) => {
    const result = new Response(value, { status, headers });
    Object.defineProperty(result, "url", { value: url });
    return result;
  };
  let polls = 0;
  const fetchImpl = async (url, options = {}) => {
    if (url.includes("/ontology/materializations") && options.method === "POST") {
      return response(JSON.stringify(pending), url, 202, {
        "content-type": "application/json",
        location: pending.statusIri,
        ...pendingHeaders,
      });
    }
    if (url === pending.statusIri) {
      polls += 1;
      return response(
        encoder.encode(fixtures.ontologySource.utf8Text),
        `${pointer.currentBinding.artifactIri}?source=${pointer.sourceKey}&binding=${pointer.currentBinding.resolutionIdentity}`,
      );
    }
    if (!records.has(url)) {
      throw new Error(`Unexpected request ${url}`);
    }
    return response(JSON.stringify(records.get(url)), url, 200, {
      "content-type": "application/json",
    });
  };
  const client = createOntologyMaterializationClient({
    serviceOrigin: fixtures.serviceOrigin,
    approvedPolicyFingerprints: [resolution.loaderProfileFingerprint],
    fetchImpl,
  });
  return client.materialize(source).then(
    (acquired) => `resolved documentIri=${acquired.documentIri} polls=${polls}`,
    (error) => `rejected code=${error.code} polls=${polls}`,
  );
}

console.log("Retry-After: 0        ->", await run({ "retry-after": "0" }));
console.log("Retry-After absent    ->", await run({}));
console.log("Retry-After invalid   ->", await run({ "retry-after": "soon" }));
console.log(
  "Retry-After past date ->",
  await run({ "retry-after": "Wed, 21 Oct 2015 07:28:00 GMT" }),
);
```

</details>

### 7.6 R3 reproduction

```text
http://example.org/onto.ttl       -> ok bytes=88 fileName=onto.ttl
http://example.org/caf%C3%A9.ttl  -> ok bytes=88 fileName=café.ttl
http://example.org/caf%E9.ttl     -> threw URIError: URI malformed
http://example.org/100%.ttl       -> threw URIError: URI malformed
```

<details>
<summary>R3 reproduction script</summary>

```js
// node repro-filename-uri.mjs <repo-root>
import { pathToFileURL } from "node:url";
import path from "node:path";

const repo = process.argv[2];
const { WebVowlImportResolver } = await import(
  pathToFileURL(path.join(repo, "src/app/js/controller/importResolver.js")).href
);
const body =
  "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n<http://example.org/o> a owl:Ontology .\n";

for (const url of [
  "http://example.org/onto.ttl",
  "http://example.org/caf%C3%A9.ttl",
  "http://example.org/caf%E9.ttl",
  "http://example.org/100%.ttl",
]) {
  const resolver = new WebVowlImportResolver({
    baseUrl: "http://localhost/",
    fetchImpl: async (requested) => {
      const response = new Response(body, {
        status: 200,
        headers: { "content-type": "text/turtle" },
      });
      Object.defineProperty(response, "url", { value: requested });
      return response;
    },
  });
  try {
    const acquired = await resolver.loadBytes(url);
    console.log(url, "-> ok", acquired.bytes.byteLength, acquired.fileName);
  } catch (error) {
    console.log(url, "-> threw", `${error.name}: ${error.message}`);
  }
}
```

</details>

### 7.7 R5 evidence

```text
node repro-control-label.mjs <repo-root>
admitted; labels: [ '"Bell\u0007Class"' ] containsBEL: true
```

<details>
<summary>R5 ingress script</summary>

```js
// node repro-control-label.mjs <repo-root>
import { pathToFileURL } from "node:url";
import path from "node:path";

const repo = process.argv[2];
const load = (relative) =>
  import(pathToFileURL(path.join(repo, relative)).href);
const { openOwl } = await load("packages/vowl/src/owl/index.js");
const { inspectModel } = await load("packages/vowl/src/index.js");
const turtle = `@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .
<http://example.org/o> a owl:Ontology .
<http://example.org/o#A> a owl:Class ; rdfs:label "Bell\\u0007Class" .
`;
const { model } = await openOwl(new TextEncoder().encode(turtle), {
  documentIri: "http://example.org/o",
  mediaType: "text/turtle",
});
const labels = inspectModel(model)
  .records.constructs.filter(({ kind }) => kind === "annotation-assertion")
  .map(({ value }) => value.lexical);
console.log(labels, labels.some((text) => text.includes("\u0007")));
```

</details>

Browser evaluation in the running application, Chrome 156:

```js
const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
text.textContent = "A\u0001B";
svg.appendChild(text);
const xml = new XMLSerializer().serializeToString(svg);
const parsed = new DOMParser().parseFromString(xml, "image/svg+xml");
// xml.includes("\u0001") === true
// parsed.getElementsByTagName("parsererror").length > 0 === true
```

### 7.8 R6 evidence

Browser evaluation in the running application at a 560 × 900 viewport, where `#menuElementContainer` had `scrollWidth` 516 and `clientWidth` 472:

```js
const scroller = document.getElementById("menuElementContainer");
scroller.scrollLeft = 30;
scroller.dispatchEvent(new WheelEvent("wheel", { deltaX: 40, deltaY: 0, bubbles: true }));
// scroller.scrollLeft === 0
scroller.scrollLeft = 30;
scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true }));
// scroller.scrollLeft === 44
```

The viewport emulation was reset and the development server stopped afterwards; `git status` showed only the three pre-existing changes.
