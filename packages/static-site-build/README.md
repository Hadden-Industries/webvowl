# Static site build

`build-static-site <approved-build-request.json>` selects a signed Git commit and produces one sealed candidate.
Use the installed, pinned build package and driver.
Give the build a private candidate parent outside the source checkout.
The profile pins the runtime, native tool files, recipe identity and material inputs.

The driver runs the native recipe through `runRecipe`, checks the verified freeze through `qualify`, and obtains the detached signature through `attest`.
The shared tool verifies the output inventory and stores the private product receipts alongside the manifest, evidence, and signature.
The only public tree is the sealed candidate's `dist/`.
Keep the candidate available until the packaging and publication consumers have finished.

The WebVOWL driver uses its committed Vite configuration and generated-asset verifier.
It installs the selected commit's dependencies in the private source capture and checks the application and worker inputs there.
The production controller supplies the pinned Node, npm, Vite compiler adapter, AWS handoff contract, and independent attestation operation.
The sealed recipe gives application and worker JavaScript content-versioned paths under `js/` and `assets/`.
Only observed generated chunks with those names are immutable. The entry page and stable resources retain their public paths and revalidation policy.

For WebVOWL ZIP parity, request both `webvowl-site-build` and `webvowl-zip-parity` in `requiredChecks` and add a `python` file input to the approved profile with the absolute executable path and SHA-256.
The WebVOWL driver uses the captured source and its locked ZIP writer installation to archive the frozen public bytes.
Python independently reopens the archive and verifies every regular member under `webvowl/` before hashing the container.
The signed build evidence binds the private ZIP receipt to the exact public manifest.

Use the reviewed WebVOWL checkout with its locked development dependencies and repository Python environment to package the finished candidate.
Use the same runtime and ZIP writer profile as the qualified build.
Pass the candidate root and manifest SHA-256 returned by `build-static-site` and a ZIP destination outside the candidate.

```sh
node util/packageSealedStaticSite.mjs <candidate-root> <manifest-sha256> <zip-path>
```

The command inventories the selected `dist/`, independently verifies the ZIP readback, and replaces the destination only when the container matches the qualified receipt.
Submit the same candidate and its `product-evidence/` sidecars for independent website admission.

Prepare the package with a frozen `npm ci --ignore-scripts` before packing.
The packed tool carries the schema validator and its locked runtime dependencies.
