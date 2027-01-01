# WebVOWL Deepmerge backport

WebVOWL applies a native npm patch to `deepmerge` 4.3.1 to preserve stricter behavior in Jest configuration merging.
The root manifest registers the [patch](../../patches/deepmerge@4.3.1.patch), and the lockfile records its integrity alongside the registry archive's integrity.
npm 12 applies the patch during installation, including installs that use `--ignore-scripts`.

## Source and correction

The patch targets `dist/cjs.js`, the entry point Jest loads from the [deepmerge 4.3.1 npm artifact](https://registry.npmjs.org/deepmerge/-/deepmerge-4.3.1.tgz).
The artifact's SHA-512 integrity is `sha512-3sUqbMEc77XqpdNO7FRyRog+eW3ph+GYCbj+rK+uYyRMuwsVy0rMiVtPn+QJlKFvWP/1PYpapqYn0Me2knFn+A==`.
The original CommonJS file's SHA-256 is `2e5160f84a1141bd927264afe4d15766f1e6cf07daef182b37ff53fea121de7d`.
The registry artifact contains the upstream MIT license and TypeScript declarations.

The correction excludes the prototype setter from the shared own-key enumeration before either input is copied.
The merge preserves other enumerable string keys and symbols.
Array behavior, cloning, and custom merge options follow the upstream implementation.
WebVOWL retains this guard for Jest configuration.
GitHub withdrew the original [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) advisory.

## Verification and replacement

The [regression tests](../../util/deepmergeSecurity.test.js) resolve Deepmerge from `jest-config` and verify the lockfile binding.
They cover the stricter merge behavior and supported options.
Run them with `npm test -- --runInBand util/deepmergeSecurity.test.js`.

For a dependency upgrade, verify the entry point Jest loads and rerun these tests against the candidate install.
Retire the patch when the installed release preserves the same behavior.
