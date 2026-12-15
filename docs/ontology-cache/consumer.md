# Ontology cache consumer

The shipped WebVOWL application enables the Hadden Industries ontology cache for remote OWL sources.
WebVOWL's loader and worker also open local files and browser-readable URLs and retain the admitted bytes for original-source export.

- **Operating a deployment?**
  See [explicit composition](#explicit-composition) for the configured provider and the direct-only option.
- **Opening an ontology?**
  See [requests and privacy](#requests-and-privacy) for the data WebVOWL may send and [source checks and updates](#source-checks-and-updates) for the controls in **Ontology overview**.

## Provider contract

The [acquired manifest](../../src/ontology-loading/contracts/contract-manifest.v1.json) pins bundle `1.0.0-draft.7`, digest `0ae9ca9bdd2c3f115bbb50d28f8bf77522fc7282f61531b1d2dea53e4a2f1671`, from [amazon-aws commit 53cf1785](https://github.com/Hadden-Industries/amazon-aws/tree/53cf178599e3bf1fd6f992e576231433488e0b28/validated-ontology-cache/contracts).
Its status `DRAFT_UNPUBLISHED` describes the pinned contract bundle.
Confirm the deployed service version and policy with the operator.

The acquired schemas, protocol examples and identity vectors in `src/ontology-loading/contracts/` are provider-owned data.
Their exact bytes and deliberate Unicode spelling use the JSON quality tool's preserved-byte producer contract; structural and safety checks remain active.
Do not edit them independently.
To deliberately reacquire this exact revision from a provider Git repository:

```powershell
node util/acquireOntologyCacheContract.mjs C:\path\to\amazon-aws
node util/generateOntologyCacheValidators.mjs
```

Acquisition reads immutable Git blobs and checks the provider manifest.
Builds and tests need no sibling checkout or network schema acquisition.
Native Ajv standalone validators are generated ahead of time; browser validation needs no runtime schema compiler or remote schema fetch.
The focused contract test checks bundle/file integrity, provider fixtures and deterministic validator regeneration.

## Explicit composition

`createCanonicalWebVowlApplication({ ontologyLoadingConfiguration })` is the deployment-owned injection point.
The [shipped composition](../../src/ontology-loading/ontologyLoadingConfiguration.js) sets `enabled: true`, uses the HTTPS Hadden Industries service and its curated OASIS catalog, and pins the approved loader-policy fingerprints.
The operator selects the endpoint at composition time.

An enabled composition supplies `enabled: true`, one HTTPS `serviceOrigin`, and exact `approvedPolicyFingerprints`.
An optional `catalogIri` selects the curated OASIS catalog.
An empty policy list admits no cached evidence.
Approval of a policy fingerprint requires the exact provider, package, runtime and loader-policy qualification in the plan.

Fixture fingerprints are synthetic and must never be enabled in production.
`deadlineMs` may shorten the finite 60-second acquisition allowance.

For an approved direct-only deployment or rollback, pass `ontologyLoadingConfiguration: { enabled: false }` at composition time.
Remote roots and imports then use ordinary direct acquisition, subject to browser CORS.
This mode makes no catalog, cache lookup, materialization or source-check requests and starts no refresh work.
Configuration, CSP, endpoint and production activation changes retain their normal approval gates.

## Requests and privacy

| Request            | Data the browser sends                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cache discovery    | A catalog GET, when configured, and a pointer lookup keyed by the SHA-256 digest of the exact logical source IRI.                                                     |
| Direct acquisition | An HTTP(S) request to the source URL with browser credentials omitted. The fragment remains part of the logical identity and is omitted from the HTTP request target. |
| Materialization    | A provider POST containing the exact requested source URL, including any query and fragment, after a qualifying unreadable direct attempt.                            |
| Saved-source check | A provider POST containing the exact source URL and mode, either `if-due` or `check-now`.                                                                             |

The cache sends browser requests without credentials.
Use public source addresses free of credentials, access tokens or private query values.
The provider's [eligible public-source policy](../plans/validated-ontology-materialization-cache-implementation-plan.md) allows eligible HTTP(S) sources that pass retrieval, parsing and publication controls to be archived with their source provenance.
The browser can report the bound source and saved-copy evidence it receives.
Actual provider and CDN logging, retention and publication depend on the deployment and require operator confirmation.

The materialization protocol uses an HTTP 303 to retrieve the saved artifact with a bodyless GET.
Fetch follows redirects, and other redirect responses can preserve the request method and body.
Recipient restrictions on the deployed endpoint and its routing require provider confirmation.
[Fetch redirect semantics](https://fetch.spec.whatwg.org/#http-redirect-fetch)

Local OWL file bytes stay in the browser.
If the file declares a remote import permitted by the resolver, WebVOWL acquires it as a separate source.
A materialization or saved-source check can therefore include the child's URL.
Remote canonical VOWL JSON uses direct acquisition.

## Acquisition and admission

With the cache enabled, WebVOWL tries these sources in order for a load:

1. The binding already acquired or explicitly selected for this load.
2. The curated catalog, if configured.
3. The exact source pointer.
4. Direct acquisition.
5. One materialization submission, if the direct failure qualifies as described below.

A fresh open gets a new context.
Within a load, WebVOWL reuses its catalog, bytes and policy evidence.
Only a browser network/CORS failure reported by the direct resolver's native `MissingImportError` with a `TypeError` cause permits materialization.
Readable HTTP failures, cancellation, parser/profile failures and resource/host limits do not.
Pending work follows only its bounded, source-specific status location; status observation never resubmits work.
Polling honors a usable Retry-After and otherwise backs off 1, 2, 4 and 8 seconds with jitter; a past date means poll now.

Each cached read checks closed provider schemas, exact logical source identity, resolution/version/validation/policy identities, approved policy, origin parser context and artifact length/SHA-256.
Metadata links are constructed against the configured service origin.

Logical IRI spelling and fragments remain distinct identities; CDN artifact paths never become parser bases.
Service parser hints do not force an automatic browser syntax choice.
The real `vowl/owl` worker still owns parsing, managed imports, source evidence, model admission and resource checks.

Malformed/incompatible discovery can degrade to direct acquisition with bounded diagnostic codes.
Observed withdrawal/quarantine tombstones prohibit stale or direct fallback.
Catalogs enforce the restricted OASIS namespace/elements, same-origin paths, duplicate handling, cycle/depth/file/byte/work bounds, cancellation and rejection of DTD/external-resource constructs.

## Source checks and updates

Open **Ontology overview** to see which source copies were saved, when they were acquired and the last successful check.
A due pointer may initiate one background `if-due` check after admission.
Fresh entries create no source-check work.
Choose **Check saved sources for updates** to request a `check-now` operation.
For a single saved source, the button names that source.
Closing or replacing the document cancels this page's observation.
The provider can complete shared work independently.

| Source-check result                                 | What happens to the open graph                                         |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| A different source version is committed             | An update is offered. The current graph stays open until you apply it. |
| HTTP 304 or only the qualification evidence changes | Check information is refreshed. The graph stays open.                  |
| The check fails                                     | The graph and the previous successful-check date are preserved.        |

Choose **Reload with updated sources** to confirm the exact candidate through the uncached source-status endpoint and reopen the model with the verified root and import bindings.
Stale discovery cannot replace that explicit selection.
Superseded, withdrawn or unconfirmed candidates preserve the current graph.

Offers belong to one load generation and semantic revision.
Editing invalidates replacement; reopen the source to apply updates after editing.
Original-source exports remain tied to the bytes actually admitted; semantic exports remain tied to the edited model.

## Verification

`npm run check` includes the consumer's protocol/identity/schema, catalog, acquisition, refresh, controller, worker and diagnostic regressions.
The exact-source metadata fixtures are synthetic provider examples.

The controlled browser check uses an installed Playwright runtime, its browsers and a loopback development server.
It intercepts requests before navigation and rejects external network connections using a loopback proxy.
The synthetic provider uses a short-lived HTTPS key and certificate and preserves native cross-origin Fetch and CORS behavior.

```powershell
node util/qualify-ontology-cache-browser.mjs C:\path\to\playwright\index.mjs chromium http://127.0.0.1:5178/ C:\outside\repo\evidence C:\path\to\openssl.exe
```

Repeat for `firefox` and `webkit`.
The receipt identifies packaged FOAF startup, the shipped application composition with intercepted traffic, the explicit direct-only composition and the isolated synthetic HTTPS protocol.
The synthetic protocol uses native CORS preflight and HTTP 303 and exercises worker admission, warm reads, refresh polling and explicit application despite stale discovery.
Live provider, CloudFront, source rights, capacity and deployment acceptance require their own evidence.

The separate `util/qualify-production-ontology-worker.mjs` check serves the current `deploy/` output, checks packaged startup, and exercises the built worker with exact root/import bytes and parser contexts using a supplied resolver in all three engines.

Run it after building, supplying the installed Playwright module, loopback development-server URL and an external evidence directory.
An optional fourth argument selects an installed Firefox executable, and a fifth argument selects the production directory to serve.
This retains the production chunk-ordering regression check alongside the consumer protocol harness.

The self-signed fixture records observed HTTP 304 responses separately.
Verify the deployed CDN/browser cache and its HTTP 304 behavior in the deployment environment.
