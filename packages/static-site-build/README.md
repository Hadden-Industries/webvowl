# Static site build

The static site build tool selects a signed Git commit and produces one sealed candidate.
Use the installed, pinned build package and driver.
Select the absolute paths to the approved Node executable, the installed controller's `cli.mjs`, and the approved build request.
Invoke those paths directly so the checkout's npm bins cannot change the controller selected for this build profile.

```powershell
& $ApprovedNode $ApprovedStaticSiteBuildCli $ApprovedBuildRequest
```

```sh
"$APPROVED_NODE" "$APPROVED_STATIC_SITE_BUILD_CLI" "$APPROVED_BUILD_REQUEST"
```

Give the build a private candidate parent outside the source checkout.
The profile pins the runtime, native tool files, recipe identity and material inputs.

The driver runs the native recipe through `runRecipe`, checks the verified freeze through `qualify`, and by default obtains a detached signature through `attest`.
Set `signRelease` to the JSON boolean `false` in the approved request to omit the detached signature and its tooling.
The runner still verifies the Git signature, output inventory and product checks and stores private receipts alongside the manifest and evidence.
For unsigned publication, pass the runner's `evidenceSha256` to the publisher through a trusted channel independent of the candidate.
The digest identifies the approved bytes but provides no proof of the builder's identity.
The only public tree is the sealed candidate's `dist/`.
Keep the candidate available until the packaging and publication consumers have finished.

The WebVOWL driver uses its committed Vite configuration and generated-asset verifier.
It installs the selected commit's dependencies in the private source capture and checks the application and worker inputs there.
Set the build request's `source.paths` to cover the selected commit's complete WebVOWL build inputs.

- Include `src` and the `packages/vowl` workspace inputs, including its package manifest, source, and schemas.
- Include `package.json`, `package-lock.json`, `.npmrc`, `patches`, `vite.config.mjs`, and `LICENSE`.
- Include the production validators' configuration files `.htmlvalidate.json`, `.stylelintrc.json`, and `eslint.config.js`.
- Include the committed compiler and generated-asset verifier modules under `util`.
  For ZIP qualification, include `util/packageSealedStaticSite.mjs`, `util/writeVerifiedZip.mjs`, and `util/verify_release_zip.py`.
  Include the packager and writer's local imports, including `packages/static-site-build/candidate-files.mjs`.

The production controller supplies the pinned Node, npm, Vite compiler adapter, AWS handoff contract, and, for signed releases, an independent attestation operation.
Pin the source verification inputs in the profile as `git`, `ssh-keygen` and `source-allowed-signers`.
Their paths must match `source.gitExecutable`, `source.signingProgram` and `source.allowedSignersFile`.
The runner validates the pins before invoking Git and uses a private copy of the exact approved signer list.
The sealed recipe gives application and worker JavaScript content-versioned paths under `js/` and `assets/`.
Only observed generated chunks with those names are immutable.
The entry page and stable resources retain their public paths and revalidation policy.

For WebVOWL ZIP parity, request both `webvowl-site-build` and `webvowl-zip-parity` in `requiredChecks` and add a `python` file input to the approved profile with the absolute executable path and SHA-256.
The WebVOWL driver uses the captured source and its locked ZIP writer installation to archive the frozen public bytes.
Python independently reopens the archive and verifies every regular member under `webvowl/` before hashing the container.
The signed build evidence binds the private ZIP receipt to the exact public manifest.

Use the reviewed WebVOWL checkout with its locked development dependencies and repository Python environment to package the finished candidate.
Use the same runtime and ZIP writer profile as the qualified build.
Pass the sealed public root and private release manifest to the repository JSON check before packaging.
Pass the candidate root, manifest SHA-256, and evidence SHA-256 from the independently trusted `build-static-site` result, plus a ZIP destination outside the candidate.
Obtain both digests from that trusted result before handing off the candidate directory.

```sh
node util/verifyGeneratedRepositoryJson.mjs --public-root "<candidate-root>/dist" --release-manifest "<candidate-root>/release-manifest.json"
node util/packageSealedStaticSite.mjs <candidate-root> <manifest-sha256> <evidence-sha256> <zip-path>
```

The command verifies the exact manifest and evidence, checks the evidence's receipt binding, inventories the selected `dist/`, and independently verifies ZIP readback.
It replaces the destination only when the container matches the qualified receipt.
Submit the same candidate and its `product-evidence/` sidecars for independent website admission.

Prepare the package with a frozen `npm ci --ignore-scripts` before packing.
The packed tool carries the schema validator and its locked runtime dependencies.
