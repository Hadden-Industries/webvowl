import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { productionManifest } from "./productionPerformance.mjs";
import { resolve, extname, sep } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
const [
  runtimePath,
  devBaseUrl,
  outputDirectory,
  firefoxExecutable,
  productionDirectory,
] = process.argv.slice(2);
assert(
  runtimePath && devBaseUrl && outputDirectory,
  "Usage: node util/qualify-production-ontology-worker.mjs <playwright index.mjs> <loopback dev URL> <evidence directory> [Firefox executable] [production directory]",
);
const root = fileURLToPath(new URL("../", import.meta.url));
const deployment = productionDirectory
  ? resolve(productionDirectory)
  : resolve(root, "deploy");
const devUrl = new URL(devBaseUrl);
assert(["http:", "https:"].includes(devUrl.protocol));
assert(["127.0.0.1", "localhost", "[::1]"].includes(devUrl.hostname));
assert.equal(devUrl.username + devUrl.password, "");
const playwright = await import(pathToFileURL(resolve(runtimePath)).href);
const fixture = JSON.parse(
  await readFile(
    resolve(
      root,
      "src/ontology-loading/contracts/fixtures/protocol-cases.v1.json",
    ),
  ),
);
const manifest = productionManifest(deployment);
const { workers } = manifest;
assert.equal(workers.length, 1);
const workerPath = workers[0];
const workerFile = workerPath.split("/").at(-1);
const childText =
  "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n<> a owl:Ontology .\n<#Child> a owl:Class .\n";
const receipt = {
  kind: "Built production worker and native OwlAPI payload with supplied root bytes and import resolver",
  startupScope:
    "Packaged application startup. The cache browser harness exercises remote acquisition separately.",
  entry: manifest.entry,
  workerFile,
  workerSha256: manifest.files.find(({ path }) => path === workerPath).sha256,
  results: [],
};
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    const path = resolve(
      deployment,
      "." +
        decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname),
    );
    if (!path.startsWith(deployment + sep)) {
      response.writeHead(403).end();
      return;
    }
    const bytes = await readFile(path);
    const type =
      {
        ".js": "application/javascript",
        ".css": "text/css",
        ".html": "text/html",
        ".json": "application/json",
        ".svg": "image/svg+xml",
      }[extname(path)] ?? "application/octet-stream";
    response.writeHead(200, { "content-type": type }).end(bytes);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
try {
  for (const engine of ["chromium", "firefox", "webkit"]) {
    const browser = await playwright[engine].launch({
      headless: true,
      ...(engine === "firefox" && firefoxExecutable
        ? { executablePath: firefoxExecutable }
        : {}),
    });
    try {
      const context = await browser.newContext({ serviceWorkers: "block" });
      const errors = [];
      const destinations = new Set([base, devUrl.origin]);
      await context.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (destinations.has(url.origin)) {
          await route.continue();
        } else {
          errors.push(`Unexpected browser request to ${url.origin}`);
          await route.abort();
        }
      });
      const page = await context.newPage();
      const requests = [];
      page.on("pageerror", (e) => errors.push(e.stack ?? e.message));
      page.on("request", (r) => requests.push(r.url()));
      await page.goto(base, { waitUntil: "networkidle" });
      assert(
        !requests.some((url) =>
          /cachedOntologySourceAcquisition|vendor-ontology-cache|ontology\/cache|ontology\/materializations/.test(
            url,
          ),
        ),
        "Packaged startup should leave the cache acquisition lazy",
      );
      const result = await page.evaluate(
        async ({ workerUrl, fixture, childText, clientUrl }) => {
          const { createCanonicalVowlWorkerClient } = await import(clientUrl);
          const client = createCanonicalVowlWorkerClient({
            createWorker: () =>
              new globalThis.Worker(workerUrl, { type: "module" }),
          });
          try {
            const modes = [];
            for (const owlMappingStrategy of ["heuristic", "unambiguous"]) {
              const imports = [];
              const result = await client.run(
                {
                  operation: "open-owl-model",
                  bytes: new TextEncoder().encode(
                    fixture.ontologySource.utf8Text,
                  ),
                  documentIri: fixture.ontologySource.parserDocumentIri,
                  owlMappingStrategy,
                },
                {
                  loadGeneration: 1,
                  baseRevision: 0,
                  resolveImport: async (iri) => {
                    imports.push(iri);
                    return {
                      bytes: new TextEncoder().encode(childText),
                      documentIri: iri,
                    };
                  },
                },
              );
              const digests = [];
              for (const source of result.checkpoint.source.sources) {
                const digest = await crypto.subtle.digest(
                  "SHA-256",
                  source.bytes,
                );
                digests.push(
                  [...new Uint8Array(digest)]
                    .map((x) => x.toString(16).padStart(2, "0"))
                    .join(""),
                );
              }
              modes.push({
                owlMappingStrategy,
                parsingMode: result.checkpoint.source.evidence.parsingMode,
                documents: result.inspection.documents.map(
                  (x) => x.documentIri,
                ),
                imports,
                digests,
              });
            }
            return modes;
          } finally {
            client.dispose();
          }
        },
        {
          workerUrl: `${base}/${workerPath}`,
          fixture,
          childText,
          clientUrl: new URL(
            "app/js/controller/canonicalVowlWorkerClient.js",
            devUrl,
          ).href,
        },
      );
      assert.deepEqual(
        result.map(({ parsingMode }) => parsingMode),
        ["compatible", "preserve"],
      );
      for (const mode of result) {
        assert.deepEqual(mode.imports, [
          fixture.ontologySource.expectedResolvedImportIri,
        ]);
        assert.deepEqual(
          new Set(mode.documents),
          new Set([
            fixture.ontologySource.parserDocumentIri,
            fixture.ontologySource.expectedResolvedImportIri,
          ]),
        );
        assert(mode.digests.includes(fixture.ontologySource.artifactSha256));
        assert(
          mode.digests.includes(
            createHash("sha256").update(childText).digest("hex"),
          ),
        );
      }
      await page.evaluate(
        async (url) => void (await import(url)),
        `${base}/js/cachedOntologySourceAcquisition.js`,
      );
      assert.deepEqual(errors, []);
      receipt.results.push({
        engine,
        version: browser.version(),
        status: "PASS",
        modes: result,
      });
    } finally {
      await browser.close();
    }
  }
  await mkdir(outputDirectory, { recursive: true });
  await writeFile(
    resolve(outputDirectory, "production-worker-result.json"),
    JSON.stringify(receipt, null, 2) + "\n",
    { flag: "wx" },
  );
  process.stdout.write(
    "Production worker: PASS in Chromium, Firefox and WebKit; both mapping modes, exact retained root/import bytes and parser contexts.\n",
  );
} finally {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
