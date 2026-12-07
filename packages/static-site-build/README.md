# Static site build

`build-static-site <approved-build-request.json>` selects a signed Git commit and produces one sealed candidate.
Use the installed, pinned build package and driver.
Give the build a private candidate parent outside the source checkout.
The profile pins the runtime, native tool files, recipe identity and material inputs.

The driver runs the native recipe through `runRecipe`, checks its final public files through `qualify`, and obtains the detached signature through `attest`.
The shared tool verifies the output inventory and stores the private product receipts alongside the manifest, evidence, and signature.
The only public tree is the sealed candidate's `dist/`.
Keep the candidate available until the packaging and publication consumers have finished.

The WebVOWL driver uses its committed Vite configuration and generated-asset verifier.
It installs the selected commit's dependencies in the private source capture and checks the application and worker inputs there.
The production controller supplies the pinned Node, npm, Vite compiler adapter, AWS handoff contract, and independent attestation operation.

Prepare the package with a frozen `npm ci --ignore-scripts` before packing.
The packed tool carries the schema validator and its locked runtime dependencies.
