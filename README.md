# WebVOWL

**Explore ontologies as interactive graphs.**
WebVOWL visualizes classes, properties, and relationships using the Visual Notation for OWL (VOWL).
Load an ontology, inspect its structure, and export a figure for a paper, lecture, or discussion.

**[Open WebVOWL](https://haddenindustries.com/webvowl/)** · [Work with an agent](#work-with-an-agent) · [Run locally](#run-locally) · [Get help](#help-and-contributing)

![WebVOWL displaying the MUTO tagging ontology, with connected classes and properties, ontology details, and exploration controls.](docs/images/webvowl-muto.png)

*The bundled MUTO example in the hosted application.*

## Try it

1. Open **Ontology** and choose an example, upload a file, or enter an ontology URL.
2. Search for a class or property, select it to inspect its details, and use **Filter** and zoom to explore the graph.
3. Use **Export** to save SVG for a figure or VOWL JSON for reopening the visualization.
   Turtle and LaTeX exports are also available, marked **alpha**.
   Use **Download original bytes** to save a retained input document as received.

> [!TIP]
> If a remote ontology cannot load because its host blocks browser requests (CORS), download the file and upload it through **Ontology**.

## Why JavaScript?

This Hadden Industries continuation moves ontology ingestion and VOWL conversion into the browser, using the JavaScript [owlapi](https://github.com/Hadden-Industries/owlapi) library.
The application can therefore run on **purely static hosting**: a university ontologist can publish it on an existing static website without asking IT to provision and maintain a dedicated Java backend.

No Java conversion service, Docker, or server-side Node.js process is required to serve the built application.
Local files are parsed in the browser.

### Ontology sources and privacy

The shipped application enables the Hadden Industries ontology cache for remote OWL sources.
WebVOWL can consult its catalog and look up a source by digest before trying a direct download with browser credentials omitted.
An unreadable network or CORS response can cause WebVOWL to send the exact source URL to the cache provider for materialization.
A saved-source check sends the URL and check mode.
These URLs can include the query and fragment, so use eligible public sources with no secrets in the address.

Local root file bytes stay in the browser.
Remote imports declared by a local OWL file can follow the same cache path as a remote OWL root.
A remote canonical VOWL JSON file is fetched directly.
The [ontology cache consumer guide](docs/ontology-cache/consumer.md) explains the provider policy, **Ontology overview** controls and the operator's direct-only option.

## Work with an agent

WebVOWL exposes **17 structured tools** through [WebMCP](https://developer.chrome.com/docs/ai/webmcp), letting a compatible browser agent load an ontology, cancel a load, and summarize, search, inspect, arrange or export the same graph you see.
Human controls and agent tools share the same application operations, so you can continue exploring the result yourself.

Ask your agent to:

- “Open FOAF, find Person, and explain its declared relationships.”
- “Hide datatypes, focus on the classes we discussed, and prepare an SVG for my lecture.”
- “Inspect this ontology's classes and properties, then show me the relevant part of the graph.”

This can shorten the path from an unfamiliar ontology to a useful explanation or figure by combining exploration and presentation steps in one request.
Ontology editing remains human-only.

> [!NOTE]
> WebMCP is experimental and requires a compatible browser and agent client.
> Open WebVOWL as a top-level page; embedded iframes do not register tools.
> Ordinary browsing needs no agent.
> Exports are downloaded from the page; attaching them to a conversation depends on the client.

See [WebMCP usage and limits](docs/webmcp.md) and the [recorded browser qualification](docs/evaluations/2026-09-10-webmcp-completion.md).

## Run locally

Use the runtime selections for this checkout before running setup.

| Runtime | Local requirement                                                              |
| ------- | ------------------------------------------------------------------------------ |
| Node.js | Use a version supported by npm and the locked dependencies.                    |
| npm     | Meet the minimum in [package.json](package.json).                              |
| Python  | Use a stable version at least as recent as [.python-version](.python-version). |

Run `node util/runtimeTargets.mjs` to display the current selections.
Use [`.node-version`](.node-version) to reproduce the exact Node version used by CI.
CI uses the npm and Python minimums as its exact reference versions.
The npm minimum is declared once in `devEngines.packageManager`; [runtime selection](util/runtimeTargets.mjs) derives the CI pin from it.
Local Node eligibility follows the installed npm and locked dependencies, independently of the exact CI Node reference.
See [CI runtime selection](docs/continuous-integration.md#select-the-runtimes) to reproduce the checks.

From the repository root, install the development dependencies and start the server.

```sh
npm run setup:development
npm run dev
```

Open the URL printed by the development server.
Setup installs the root npm lock with lifecycle scripts disabled, including both quality packages.
It prepares `.venv` from the [hashed Python lock](requirements.lock.txt), builds PyYAML from source, and runs `pip check`.
Setup reuses a usable environment and leaves agent configuration inactive.

### Choose a check

| Task                                     | Command                              |
| ---------------------------------------- | ------------------------------------ |
| Run the complete local check             | `npm run check`                      |
| Run the Jest suite                       | `npm test -- --runInBand`            |
| Check Python formatting, lint and setup  | `npm run check:python`               |
| Check authored Markdown                  | `npm run check:docs`                 |
| Check owned JSON                         | `npm run check:json`                 |
| Verify bundled corpus bytes and locators | `npm run check:corpus-storage`       |
| Build or preview the application         | `npm run build` or `npm run preview` |

The complete check and full Jest suite require the [sibling ontology corpus](#test-corpus).
The complete check validates source and corpus storage, runs the tests, then builds the application and verifies generated JSON and bundled paths.
`npm run format:check` checks formatting without writing.
`npm run lint` runs application and Python lint, then checks Markdown and JSON.
`npm run build` runs application formatting and lint checks before Vite writes to `deploy/`.
`npm run build:bundle` runs the Vite build used by CI.

Use the [CI and quality check guide](docs/continuous-integration.md) to inspect scope, preview formatting, or run the same post-build JSON check as CI.
For opt-in dependency views and affected Jest feedback, see [Dependency graphs and affected Jest tests](docs/dependency-graph-and-tests.md).

### Create a production ZIP

Run [development setup](#run-locally) to prepare the repository's Python environment.
From a clean source commit, build and package the application.

```sh
npm run build
npm run zip
```

The archive is named `webvowl-<branch>-<short-sha>.zip` and contains the verified public production files under `webvowl/`.
The ZIP command reopens the finished archive with Python and checks every member's path, decompressed size and SHA-256 before replacing an existing ZIP.
Retain its success output with the source identity and the SHA-256 digests for the captured compiler inputs, production manifest and archive.
Operator files stay in `deploy/`.
Run `npm run build` to refresh an older release receipt or development output before packaging.
Release builds give the app and worker compilers a private read-only copy of the selected repository inputs.
Start the release entry from the prepared checkout with the selected Node.js toolchain.
After capture, Vite loads the project configuration and generated asset owner from that copy.
The running entry publishes the receipt after the captured build completes.
Workspace and local-file packages resolve to their captured files according to the npm lock.
The build uses the checkout's installed third-party dependencies and tools.

#### Package an approved working tree

When the release owner approves a working-tree build, review the changes and run `node util/releaseSource.mjs`.
The report identifies the base Git revision and the measured working files with their SHA-256 hashes.
Keep any saved review report outside the checkout so the report itself can stay outside the measured inputs.
Use the approved `sourceInputSha256` for the production build.

```sh
WEBVOWL_APPROVED_SOURCE_SHA256="<approved-digest>" npm run build
npm run zip
```

In PowerShell, use a child shell to keep the approval scoped to the build.

```powershell
pwsh -NoProfile -Command '$env:WEBVOWL_APPROVED_SOURCE_SHA256 = "<approved-digest>"; npm run build'
npm run zip
```

The measurement covers the locked dependency declarations, working files and Vite environment inputs.
Packaging checks the measurement again, and the build receipt records its digest separately from the base commit.
The production build checks the selected source at finalization.
It also checks the original buffers received by Vite's static-copy transforms against the captured files.
If the build is interrupted, the production entry lets Vite settle and then removes its private capture.
Abrupt process termination can leave its `webvowl-compiler-source-*` directory in system temporary storage.

### JSON quality and producer ownership

Use `npm run check:json` for a human-readable report, or `npm run --silent inspect:json` to stream version-5 NDJSON.
Both commands check the complete owned scope, including bundled JSON.
The final `execution-terminal` reports the repository result.

Use `npm run format:json` to repair eligible JSON presentation.
Normalize specific writable files with `npm run normalize:json -- -- path/to/source.json`.
Both scripts write eligible files.
Repair protected outputs through their owning source or producer.

The [JSON policy](.json-quality.json) records write protection, narrow NFC exemptions, and expected diagnostics for conformance fixtures.
Keep general JSON checks separate from corpus storage and VOWL domain validation.
For comparisons of controller state, view signatures, or archived byte views, see [Graph data comparisons](docs/rendering-performance-follow-up-results.md#compare-graph-data).

### Select shared npm dependencies

The root [package.json](package.json) owns the versions for dependencies shared by the application and the private VOWL workspace.
The workspace declares those dependencies with `*` and resolves the selections recorded in the root npm lockfile.
Declare VOWL-only dependencies in [its workspace manifest](packages/vowl/package.json).
The root `picomatch` declaration selects upstream releases in the supported 4.x range.
The toolchain tests verify the package that Markdown Quality, Vite, Stylelint, and Dependency Cruiser resolve.

### Select and verify the OwlAPI dependency

Application and VOWL consumers use the `owlapi` import name.
Set `dependencies.owlapi` in the root [package.json](package.json) to `npm:PACKAGE_NAME@VERSION` for an exact registry version or `npm:PACKAGE_NAME@>=VERSION` for a minimum.
For a Git source, use `git+https://github.com/Hadden-Industries/owlapi.git#FULL_40_CHARACTER_COMMIT`.
The root override and private VOWL workspace inherit that selection.
`npm ci` installs the exact archive recorded in `package-lock.json`.

Regenerate the root lock, then run `npm ci --ignore-scripts` and the consumer checks.
See [OwlAPI dependency selection](docs/owlapi-git-adoption.md) for payload verification and lock maintenance.

### Update the Python lock

The [development requirements](requirements-dev.txt) set minimum versions.
Setup and CI install exact versions from the [hashed lock](requirements.lock.txt).
Run the resolver from the repository's `.venv`.

```sh
node util/runRepositoryPython.mjs -m piptools compile --allow-unsafe --generate-hashes --no-strip-extras --output-file=requirements.lock.txt requirements-dev.txt
```

The resolver preserves compatible selections.
To upgrade a specific package, add `--upgrade-package NAME`, review the lock diff, rerun `npm run setup:development`, and run `npm run check:python`.
After an approved change to [.python-version](.python-version), regenerate Ruff's target with `node util/pythonTarget.mjs --write`.

### Test corpus

The corpus tests read `../universal-ontology/dist` beside this checkout.
The [CI workflow](.github/workflows/webvowl-ci.yml) pins the Universal Ontology revision and copies its `src/external`, `src/iso`, `src/iso-iec`, and `src/universal` directories into that repository's `dist/` directory.
Prepare the same static corpus for local full-suite checks, preserving its licence and per-ontology notices.
An absent corpus is a missing test prerequisite.

### Agent tooling

The independent `util/set_up_mcp_servers.py` utility remains available.
External skills use the independently deployed `tools/repository-skills.pyz`, remote declarations and acquisition metadata in `skills-lock.json`, and agent targets and invocation policies in `repository-skills.json`.
Run `npm run plan:skill-reconciliation`, review its exact diff, then use `npm run apply:skill-reconciliation-plan -- PLAN_ID` to publish that saved candidate without reacquisition.

The CLI resolves `skills@latest` once per plan and supports optional per-skill branch, tag or commit refs; floating refs do not become mandatory pins.
Unrelated installed skills and native lock entries survive; removing a declaration never prunes an installation.
Use `node util/runRepositoryPython.mjs tools/repository-skills.pyz recover PLAN_ID` to recover an interrupted publication.
Generated local configuration and retained historical evidence remain ignored by Git.

## Help and contributing

[Report a bug or request a feature](https://github.com/Hadden-Industries/webvowl/issues), including reproduction steps, browser details, and a shareable example ontology.
Include relevant test/build results with changes.
For browser or export changes, also record the scenario, expected result, observed behavior, and any verification limits.

<details>
<summary>Project history and legacy links</summary>

This project continues [VisualDataWeb/WebVOWL](https://github.com/VisualDataWeb/WebVOWL).
Its early history was imported from SVN after version 0.4.0; historical Git cleanup can make early commits look unusual.
The legacy `visualdataweb.org` domain is no longer associated with the project.
[TIB hosts a separate WebVOWL service](https://service.tib.eu/webvowl/).

</details>

## License

Copyright © 2014–2026 Vincent Link, Steffen Lohmann, Eduard Marbach, Stefan Negru, Vitalis Wiens, Maksym Shostak.

Licensed under **GNU AGPL version 3 only** (`AGPL-3.0-only`), except as stated below.
See [LICENSE](LICENSE).

The Canonical VOWL schemas and conformance data in `packages/vowl` are licensed under the [BSD 3-Clause License](LICENSES/BSD-3-Clause.txt).
[REUSE.toml](REUSE.toml) lists the files covered; the package's code remains AGPL-3.0-only.
Canonical VOWL specification documents that state a CC BY 4.0 licence are licensed under [CC BY 4.0](LICENSES/CC-BY-4.0.txt); the dated records in `docs/specs/` remain AGPL-3.0-only.
Those schemas, data and documents are copyright © 2026 Maksym Shostak.
