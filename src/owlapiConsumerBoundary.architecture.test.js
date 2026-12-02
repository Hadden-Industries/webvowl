import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Linter } from "eslint";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PACKAGE_JSON_PATH = path.join(ROOT, "package.json");
const PACKAGE_LOCK_PATH = path.join(ROOT, "package-lock.json");
const INSTALLED_PACKAGE_JSON_PATH = path.join(
  ROOT,
  "node_modules",
  "owlapi",
  "package.json",
);
const LOCAL_PACKAGE_SOURCE_PATH = path.join(ROOT, "src", "owlapi-js");
const INSTALLED_PACKAGE_PATH = path.join(ROOT, "node_modules", "owlapi");
const UTILITY_PATH = path.join(ROOT, "util");

// The root manifest is the only editable OwlAPI source/version selector.
const EXPECTED_PACKAGE_SPECIFIER = JSON.parse(
  readFileSync(PACKAGE_JSON_PATH, "utf8"),
).dependencies.owlapi;
const LOCKED_PACKAGE = JSON.parse(readFileSync(PACKAGE_LOCK_PATH, "utf8"))
  .packages["node_modules/owlapi"];
const npmRequire = createRequire(process.env.npm_execpath);
const parsePackageSpecifier = npmRequire("npm-package-arg");
const { satisfies, valid } = npmRequire("semver");
const archiveIntegrity = /^sha512-[A-Za-z0-9+/]+={0,2}$/u;
const registryPackageSelection = (specifier) => {
  try {
    const parsed = parsePackageSpecifier.resolve("owlapi", specifier, ROOT);
    if (parsed.type !== "alias") {
      return undefined;
    }
    const { type, fetchSpec, name } = parsed.subSpec;
    if (type === "version") {
      return { name, version: fetchSpec };
    }
    if (
      type === "range" &&
      fetchSpec.startsWith(">=") &&
      valid(fetchSpec.slice(2).trim())
    ) {
      return { name, range: fetchSpec };
    }
    return undefined;
  } catch {
    return undefined;
  }
};
const immutableGitCoordinate = (specifier) => {
  try {
    const parsed = parsePackageSpecifier.resolve("owlapi", specifier, ROOT);
    return (
      parsed.type === "git" && /^[a-f0-9]{40}$/u.test(parsed.gitCommittish)
    );
  } catch {
    return false;
  }
};
// npm verifies a registry archive by its lockfile integrity, but compares none
// for a Git dependency, whose identity is its commit (npm/rfcs#525).
const trustedArchiveRequest = (specifier, lockedPackage) => {
  const registry = registryPackageSelection(specifier);
  if (registry) {
    const { name, version, resolved, integrity } = lockedPackage ?? {};
    const versionMatches = registry.range
      ? satisfies(version, registry.range)
      : version === registry.version;
    if (
      name !== registry.name ||
      !versionMatches ||
      !/^https:\/\//u.test(resolved) ||
      !archiveIntegrity.test(integrity)
    ) {
      throw new Error(
        `The locked registry archive does not match ${specifier}`,
      );
    }
    return { spec: resolved, integrity };
  }
  if (immutableGitCoordinate(specifier)) {
    return { spec: lockedPackage.resolved, integrity: undefined };
  }
  throw new Error(
    `Expected a registry alias with a version or minimum, or an immutable Git commit for ${specifier}`,
  );
};
const EXPECTED_EXPORTS = {
  ".": "./index.js",
  "./apibinding": "./apibinding/index.js",
  "./model": "./model/index.js",
  "./io": "./io/index.js",
  "./formats": "./formats/index.js",
  "./profiles": "./profiles/index.js",
  "./util": "./util/index.js",
};
const APPROVED_IMPORT_SPECIFIERS = new Set([
  "owlapi",
  "owlapi/apibinding",
  "owlapi/model",
  "owlapi/io",
  "owlapi/formats",
  "owlapi/profiles",
]);
const OWLAPI_OWNED_ROOT_DEPENDENCIES = [
  "@rdfjs/data-model",
  "@rdfjs/dataset",
  "jsonld",
  "n3",
  "rdfxml-streaming-parser",
];
const WEBVOWL_OWNED_XML_DEPENDENCY = "0.9.12";
const PACKAGE_CONFIGURATION_KEYS = ["imports", "resolutions"];
const CONFIGURATION_PATHS = [
  path.join(ROOT, "vite.config.mjs"),
  path.join(ROOT, "eslint.config.js"),
];
const MODULE_SPECIFIER_RULE_ID = "boundary/collect-module-specifiers";
const javascriptLinter = new Linter({ cwd: ROOT });

const readJson = (filePath) => JSON.parse(readFileSync(filePath, "utf8"));

const packagePayload = (directory = INSTALLED_PACKAGE_PATH, root = directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    // Nested installed dependencies have their own lock identities.
    if (entry.name === "node_modules") {
      return [];
    }
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      return packagePayload(filePath, root);
    }
    if (!entry.isFile()) {
      throw new Error(`Unexpected non-file in OwlAPI payload: ${filePath}`);
    }
    return [
      [
        path.relative(root, filePath).replaceAll("\\", "/"),
        createHash("sha256").update(readFileSync(filePath)).digest("hex"),
      ],
    ];
  });

const hasUnexpectedOwlapiReference = (manifest) => {
  const manifestWithoutCoordinate = structuredClone(manifest);
  delete manifestWithoutCoordinate.dependencies?.owlapi;
  if (manifestWithoutCoordinate.overrides?.owlapi === "$owlapi") {
    delete manifestWithoutCoordinate.overrides.owlapi;
  }
  return /\bowlapi(?:-js)?\b/iu.test(JSON.stringify(manifestWithoutCoordinate));
};

const boundedDiagnostics = (violations) => ({
  count: violations.length,
  sample: violations.slice(0, 20),
});

const relative = (filePath) =>
  path.relative(ROOT, filePath).replaceAll("\\", "/");

const sourceFiles = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      // Vite's root is src/, so its generated dependency cache can live here.
      // Inspect authored consumers, not dependency output changing under Vite.
      return entry.name === "node_modules" ? [] : sourceFiles(absolutePath);
    }
    return /\.(?:js|mjs)$/u.test(entry.name) ? [absolutePath] : [];
  });

const isWithin = (parentPath, childPath) => {
  const relativePath = path.relative(parentPath, childPath);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
};

const literalModuleSpecifier = (node) => {
  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (
    node?.type === "TemplateLiteral" &&
    node.expressions.length === 0 &&
    node.quasis.length === 1
  ) {
    return node.quasis[0].value.cooked ?? node.quasis[0].value.raw;
  }
  return undefined;
};

const moduleSpecifierCollectorRule = (specifiers) => ({
  meta: {
    schema: [],
    type: "problem",
  },
  create: () => {
    const collect = (node) => {
      const specifier = literalModuleSpecifier(node);
      if (specifier !== undefined) {
        specifiers.push(specifier);
      }
    };

    return {
      CallExpression(node) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require"
        ) {
          collect(node.arguments[0]);
        }
      },
      ExportAllDeclaration(node) {
        collect(node.source);
      },
      ExportNamedDeclaration(node) {
        collect(node.source);
      },
      ImportDeclaration(node) {
        collect(node.source);
      },
      ImportExpression(node) {
        collect(node.source);
      },
    };
  },
});

const importedSpecifiersFromSource = (
  source,
  sourceName = "<provided source>",
) => {
  const specifiers = [];
  const messages = javascriptLinter.verify(
    source,
    [
      {
        languageOptions: {
          ecmaVersion: "latest",
          sourceType: "module",
        },
        plugins: {
          boundary: {
            rules: {
              "collect-module-specifiers":
                moduleSpecifierCollectorRule(specifiers),
            },
          },
        },
        rules: {
          [MODULE_SPECIFIER_RULE_ID]: "error",
        },
      },
    ],
    {
      allowInlineConfig: false,
    },
  );
  if (messages.length > 0) {
    const diagnostics = messages.map(
      ({ column, line, message }) => `${line}:${column} ${message}`,
    );
    throw new SyntaxError(
      `Cannot inspect module references in ${sourceName}:\n${diagnostics.join("\n")}`,
    );
  }
  return specifiers;
};

const importedSpecifiers = (filePath) =>
  importedSpecifiersFromSource(
    readFileSync(filePath, "utf8"),
    relative(filePath),
  );

const importBoundaryViolations = () => {
  const violations = [];
  for (const sourceRoot of [
    path.join(ROOT, "src"),
    UTILITY_PATH,
    path.join(ROOT, "packages", "vowl", "src"),
  ]) {
    for (const filePath of sourceFiles(sourceRoot)) {
      for (const specifier of importedSpecifiers(filePath)) {
        if (
          (specifier === "owlapi" || specifier.startsWith("owlapi/")) &&
          !APPROVED_IMPORT_SPECIFIERS.has(specifier)
        ) {
          violations.push(`${relative(filePath)} -> ${specifier}`);
          continue;
        }

        if (
          specifier.includes("owlapi-js") ||
          specifier.includes("node_modules/owlapi")
        ) {
          violations.push(`${relative(filePath)} -> ${specifier}`);
          continue;
        }

        if (!specifier.startsWith(".")) {
          continue;
        }

        const resolved = path.resolve(path.dirname(filePath), specifier);
        if (
          isWithin(LOCAL_PACKAGE_SOURCE_PATH, resolved) ||
          isWithin(INSTALLED_PACKAGE_PATH, resolved)
        ) {
          violations.push(`${relative(filePath)} -> ${specifier}`);
        }
      }
    }
  }
  return violations.sort();
};

const packageDevelopmentMaterial = () => {
  const present = [];
  for (const directory of [
    LOCAL_PACKAGE_SOURCE_PATH,
    path.join(UTILITY_PATH, "owlapi-reference"),
  ]) {
    if (existsSync(directory)) {
      present.push(relative(directory));
    }
  }

  const packageUtilityPattern =
    /^(?:benchmark-owlapi-.*\.mjs|generate-w3c-.*\.mjs|measure-owlapi-.*\.mjs|audit-w3c-rdf-to-owl-fixtures\.mjs|verify-owlapi-rdfxml-corpus\.mjs|generate-owlapi-benchmark-fixtures\.js)$/u;
  present.push(
    ...readdirSync(UTILITY_PATH, { withFileTypes: true })
      .filter(
        (entry) => entry.isFile() && packageUtilityPattern.test(entry.name),
      )
      .map((entry) => `util/${entry.name}`),
  );
  return present.sort();
};

describe("installed owlapi consumer boundary", () => {
  test.each([
    ["npm:@example/ontology@1.2.3", true],
    ["npm:ontology@1.2.3-rc.4", true],
    ["npm:@example/ontology@>=1.2.3", true],
    [`git+https://github.com/example/ontology.git#${"a".repeat(40)}`, true],
    ["npm:@example/ontology@latest", false],
    ["npm:@example/ontology@*", false],
    ["npm:@example/ontology@^1.2.3", false],
    ["git+https://github.com/example/ontology.git#main", false],
    ["git+https://github.com/example/ontology.git#abc123", false],
    ["*", false],
  ])(
    "accepts supported registry and Git source selectors: %s",
    (specifier, accepted) => {
      expect(
        Boolean(registryPackageSelection(specifier)) ||
          immutableGitCoordinate(specifier),
      ).toBe(accepted);
    },
  );

  test.each([
    [
      "npm:@example/ontology@1.2.3",
      {
        name: "@example/ontology",
        version: "1.2.3",
        resolved:
          "https://registry.npmjs.org/@example/ontology/-/ontology-1.2.3.tgz",
        integrity: "sha512-AAAA",
      },
      {
        spec: "https://registry.npmjs.org/@example/ontology/-/ontology-1.2.3.tgz",
        integrity: "sha512-AAAA",
      },
    ],
    [
      "npm:@example/ontology@>=1.2.3",
      {
        name: "@example/ontology",
        version: "1.3.0",
        resolved:
          "https://registry.npmjs.org/@example/ontology/-/ontology-1.3.0.tgz",
        integrity: "sha512-AAAA",
      },
      {
        spec: "https://registry.npmjs.org/@example/ontology/-/ontology-1.3.0.tgz",
        integrity: "sha512-AAAA",
      },
    ],
    [
      `git+https://github.com/example/ontology.git#${"a".repeat(40)}`,
      {
        resolved: `git+https://github.com/example/ontology.git#${"a".repeat(40)}`,
        integrity: "sha512-BBBB",
      },
      {
        spec: `git+https://github.com/example/ontology.git#${"a".repeat(40)}`,
        integrity: undefined,
      },
    ],
  ])(
    "verifies the locked archive for %s",
    (specifier, lockedPackage, request) => {
      expect(trustedArchiveRequest(specifier, lockedPackage)).toEqual(request);
    },
  );

  test("rejects a moving Git ref as a trusted source", () => {
    expect(() =>
      trustedArchiveRequest(
        "git+https://github.com/example/ontology.git#main",
        {
          resolved: "git+https://github.com/example/ontology.git#main",
          integrity: "sha512-CCCC",
        },
      ),
    ).toThrow("Expected a registry alias with a version or minimum");
  });

  test.each([
    ["npm:@example/ontology@>=1.2.3", "1.2.2"],
    ["npm:@example/ontology@>=1.2.3", "1.2.3-rc.4"],
    ["npm:@example/ontology@1.2.3+first", "1.2.3+second"],
  ])("rejects a lock for %s at version %s", (specifier, version) => {
    expect(() =>
      trustedArchiveRequest(specifier, {
        name: "@example/ontology",
        version,
        resolved: `https://registry.npmjs.org/@example/ontology/-/ontology-${version}.tgz`,
        integrity: "sha512-AAAA",
      }),
    ).toThrow("The locked registry archive does not match");
  });

  test("collects supported static, dynamic, and CommonJS module references", () => {
    const source = [
      'import model from "owlapi/model";',
      'export { StringDocumentSource } from "owlapi/io";',
      'export * from "owlapi/formats";',
      'void import("../node_modules/owlapi/internal/dynamic.js", { with: {} });',
      "void import(`owlapi/apibinding`);",
      'require("owlapi");',
    ].join("\n");

    expect(importedSpecifiersFromSource(source)).toEqual([
      "owlapi/model",
      "owlapi/io",
      "owlapi/formats",
      "../node_modules/owlapi/internal/dynamic.js",
      "owlapi/apibinding",
      "owlapi",
    ]);
  });

  test("does not treat comments or strings as module references", () => {
    const source = [
      "const prose = 'import(\"owlapi/internal/in-a-string.js\")';",
      "/*",
      'export * from "owlapi/internal/in-a-comment.js";',
      "*/",
      '// require("owlapi/internal/in-a-line-comment.js");',
    ].join("\n");

    expect(importedSpecifiersFromSource(source)).toEqual([]);
  });

  test("fails closed when a source file cannot be parsed", () => {
    expect(() => importedSpecifiersFromSource("import(")).toThrow(
      "Cannot inspect module references in <provided source>:\n1:8 Parsing error: Unexpected token",
    );
  });

  test("declares the package selector and only inventory-proven WebVOWL dependencies", () => {
    const manifest = readJson(PACKAGE_JSON_PATH);

    expect(manifest.dependencies?.owlapi).toBe(EXPECTED_PACKAGE_SPECIFIER);
    expect(
      Boolean(registryPackageSelection(EXPECTED_PACKAGE_SPECIFIER)) ||
        immutableGitCoordinate(EXPECTED_PACKAGE_SPECIFIER),
    ).toBe(true);
    expect(manifest.overrides?.owlapi).toBe("$owlapi");
    expect(manifest.devDependencies?.owlapi).toBeUndefined();
    expect(manifest.dependencies?.["@xmldom/xmldom"]).toBe(
      WEBVOWL_OWNED_XML_DEPENDENCY,
    );
    expect(
      OWLAPI_OWNED_ROOT_DEPENDENCIES.filter(
        (name) =>
          Object.hasOwn(manifest.dependencies ?? {}, name) ||
          Object.hasOwn(manifest.devDependencies ?? {}, name),
      ),
    ).toEqual([]);
  });

  test("locks the single root-selected source and archive integrity for both consumers", () => {
    const lockfile = readJson(PACKAGE_LOCK_PATH);
    const rootPackage = lockfile.packages?.[""];
    const installedPackage = lockfile.packages?.["node_modules/owlapi"];

    expect([3, 4]).toContain(lockfile.lockfileVersion);
    expect(rootPackage?.dependencies?.owlapi).toBe(EXPECTED_PACKAGE_SPECIFIER);
    expect(installedPackage?.integrity).toMatch(archiveIntegrity);
    if (registryPackageSelection(EXPECTED_PACKAGE_SPECIFIER)) {
      expect(() =>
        trustedArchiveRequest(EXPECTED_PACKAGE_SPECIFIER, installedPackage),
      ).not.toThrow();
    } else {
      expect(installedPackage?.resolved).toBe(EXPECTED_PACKAGE_SPECIFIER);
    }
    expect(lockfile.packages?.["packages/vowl"]?.dependencies?.owlapi).toBe(
      "*",
    );
    expect(
      Object.keys(lockfile.packages).filter((key) =>
        key.endsWith("node_modules/owlapi"),
      ),
    ).toEqual(["node_modules/owlapi"]);
    expect(
      readJson(path.join(ROOT, "packages/vowl/package.json")).dependencies
        .owlapi,
    ).toBe("*");
    expect(installedPackage?.link).toBeUndefined();
  });

  test("installed payload matches the locked source with no second pinned identity", async () => {
    expect(lstatSync(INSTALLED_PACKAGE_PATH).isSymbolicLink()).toBe(false);
    const directory = mkdtempSync(
      path.join(tmpdir(), "webvowl-owlapi-payload-"),
    );
    try {
      // Ask npm's own fetcher for the locked source through npm's cache, as
      // installation does: it verifies a registry archive by its lockfile
      // integrity, and packs a Git commit with npm's file selection, which
      // reads the clone through npm's Arborist. It fetches only what the cache
      // lacks, extracts in-process and runs no scripts.
      const cache = execFileSync(
        process.execPath,
        [process.env.npm_execpath, "config", "get", "cache"],
        {
          cwd: ROOT,
          encoding: "utf8",
          windowsHide: true,
        },
      ).trim();
      const { spec, integrity } = trustedArchiveRequest(
        EXPECTED_PACKAGE_SPECIFIER,
        LOCKED_PACKAGE,
      );
      await npmRequire("pacote").extract(spec, directory, {
        Arborist: npmRequire("@npmcli/arborist"),
        cache: path.join(cache, "_cacache"),
        integrity,
        ignoreScripts: true,
      });
      const sort = (inventory) =>
        inventory.sort(([left], [right]) =>
          left < right ? -1 : left > right ? 1 : 0,
        );
      expect(sort(packagePayload())).toEqual(sort(packagePayload(directory)));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 120000);

  test("observes the approved installed identity and public exports", () => {
    expect(existsSync(INSTALLED_PACKAGE_JSON_PATH)).toBe(true);
    const installedManifest = readJson(INSTALLED_PACKAGE_JSON_PATH);

    expect(installedManifest.name).toBe(LOCKED_PACKAGE.name);
    expect(installedManifest.version).toBe(LOCKED_PACKAGE.version);
    expect(installedManifest.exports).toEqual(
      expect.objectContaining(EXPECTED_EXPORTS),
    );
  });

  test("imports owlapi only through approved public package specifiers", () => {
    expect(boundedDiagnostics(importBoundaryViolations())).toEqual({
      count: 0,
      sample: [],
    });
  });

  test("contains no maintained package source or package-development utilities", () => {
    expect(boundedDiagnostics(packageDevelopmentMaterial())).toEqual({
      count: 0,
      sample: [],
    });
  });

  test("permits only the VOWL workspace and the native root selector reference", () => {
    const manifest = readJson(PACKAGE_JSON_PATH);
    const forbiddenKeys = PACKAGE_CONFIGURATION_KEYS.filter((key) =>
      Object.hasOwn(manifest, key),
    );
    const configurationMentions = CONFIGURATION_PATHS.filter((filePath) =>
      /\bowlapi(?:-js)?\b/iu.test(readFileSync(filePath, "utf8")),
    ).map(relative);

    expect(manifest.workspaces).toEqual(["packages/vowl"]);
    expect(
      readJson(path.join(ROOT, "packages", "vowl", "package.json")).name,
    ).toBe("vowl");
    expect(forbiddenKeys).toEqual([]);
    expect(hasUnexpectedOwlapiReference(manifest)).toBe(false);
    expect(configurationMentions).toEqual([]);
  });

  test("permits unrelated dependency overrides beside the approved OWLAPI coordinate", () => {
    expect(
      hasUnexpectedOwlapiReference({
        dependencies: { owlapi: EXPECTED_PACKAGE_SPECIFIER },
        overrides: {
          owlapi: "$owlapi",
          "development-tool": { "yaml-parser": "4.0.0" },
        },
      }),
    ).toBe(false);
  });

  test.each([
    ["direct", { owlapi: "file:../owlapi" }],
    ["scoped", { "@hadden-industries/owlapi": "1.0.0" }],
    ["version-qualified", { "owlapi@0.1.0-rc.1": "1.0.0" }],
    ["nested", { consumer: { owlapi: "file:../owlapi" } }],
    ["alias", { replacement: "npm:@hadden-industries/owlapi@1.0.0" }],
  ])("detects %s OWLAPI overrides", (_kind, overrides) => {
    expect(
      hasUnexpectedOwlapiReference({
        dependencies: { owlapi: EXPECTED_PACKAGE_SPECIFIER },
        overrides,
      }),
    ).toBe(true);
  });
});
