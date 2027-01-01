import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer as createProxyServer } from "node:http";
import { createServer } from "node:https";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import canonicalize from "canonicalize";
import { ONTOLOGY_CACHE_CONFIGURATION } from "../src/ontology-loading/ontologyLoadingConfiguration.js";
import {
  cacheBrowserGraph,
  composeCacheBrowser,
  openBrowserSource,
  openCacheBrowserPage,
  openCacheOverview,
  qualifyCacheCompositions,
} from "./ontologyCacheBrowserApplication.mjs";
import { observeBrowserFetchRedirects } from "./observeBrowserFetchRedirects.mjs";

// Caller-selected installed Playwright and browsers; no installation or production activation.
const [runtimePath, engine, baseUrl, outputDirectory, openssl, executablePath] =
  process.argv.slice(2);
assert(
  runtimePath &&
    ["chromium", "firefox", "webkit"].includes(engine) &&
    baseUrl &&
    outputDirectory &&
    openssl,
  "Usage: node util/qualify-ontology-cache-browser.mjs <playwright index.mjs> <engine> <dev URL> <evidence directory> <openssl>",
);
const playwright = await import(pathToFileURL(resolve(runtimePath)).href);
const fixtures = JSON.parse(
  await readFile(
    new URL(
      "../src/ontology-loading/contracts/fixtures/protocol-cases.v1.json",
      import.meta.url,
    ),
  ),
);
const example = (id) =>
  structuredClone(
    fixtures.schemaExamples.find((entry) => entry.id === id).value,
  );
const scratch = await mkdtemp(join(tmpdir(), "webvowl-cache-browser-"));
const output = resolve(outputDirectory);
await mkdir(output, { recursive: true });
const receipt = {
  engine,
  checks: [],
  errors: [],
  scope:
    "Local development application entry and worker with controlled acquisition. Each observation records the composition exercised. Live provider and deployed behavior require separate evidence.",
};
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const identity = (domain, value) =>
  hash(`hadden-ontology-cache/${domain}/v1\n${canonicalize(value)}`);
let browser;
let server;
let proxy;
let serviceOrigin;
let confirmation = "offered";
let duePointer = false;
const requests = [];
const admitted = new Set();
const records = new Map();
const sources = new Map();
const documentIri = fixtures.ontologySource.parserDocumentIri;
const originalIri =
  "https://ontology.example.test/root.ttl?second=2&first=%2F#root";
const childIri = `${fixtures.ontologySource.expectedResolvedImportIri}?second=2&first=%2F#child`;
const rootText = fixtures.ontologySource.utf8Text.replace(
  "<child.ttl>",
  "<child.ttl?second=2&first=%2F#child>",
);
const childText =
  "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n<> a owl:Ontology .\n<#Child> a owl:Class .\n";
const directRootText = fixtures.ontologySource.utf8Text.replace(
  "<child.ttl>",
  `<${childIri}>`,
);
const freshDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const pastDate = new Date(Date.now() - 1000).toISOString();
const materializationPath = "/ontology/materializations";
const catalogPath = "/ontology/catalog-v001.xml";

function fixtureRequestKind(method, path) {
  if (method === "OPTIONS") return "preflight";
  if (path === catalogPath) return "catalog";
  if (path.startsWith("/ontology/cache/provenance/sources/")) return "pointer";
  if (path === materializationPath && method === "POST")
    return "materialization";
  if (/\/refreshes(?:\/|$)/u.test(path)) {
    return method === "POST" ? "refresh" : "refreshStatus";
  }
  if (path.startsWith(materializationPath + "/")) return "sourceStatus";
  if (path.startsWith("/ontology/cache/artifacts/")) return "artifact";
  return "evidence";
}

function targetWithoutFragment(iri) {
  const url = new URL(iri);
  url.hash = "";
  return url.href;
}

function representation(
  text,
  requestedDocumentIri,
  parserDocumentIri,
  generation,
  origin = serviceOrigin,
  evidence = records,
) {
  const bytes = Buffer.from(text);
  const sourceKey = hash(requestedDocumentIri);
  const artifactSha256 = hash(bytes);
  const sourceVersionIdentity = identity("source-version", {
    sourceKey,
    artifactSha256,
    effectiveRetrievalIri: parserDocumentIri,
    parserDocumentIri,
  });
  const validation = example("A-validation");
  Object.assign(validation.identityInputs, {
    artifactSha256,
    parserDocumentIri,
  });
  validation.validationIdentity = identity(
    "document-validation",
    validation.identityInputs,
  );
  const resolution = example("A-resolution");
  Object.assign(resolution, {
    sourceKey,
    generation,
    requestedDocumentIri,
    retrievalIri: targetWithoutFragment(requestedDocumentIri),
    effectiveRetrievalIri: parserDocumentIri,
    parserDocumentIri,
    artifactSha256,
    artifactByteLength: bytes.length,
    sourceVersionIdentity,
    validationIdentity: validation.validationIdentity,
    artifactIri: `${origin}/ontology/cache/artifacts/sha256/${artifactSha256}`,
    validationIri: `${origin}/ontology/cache/validations/sha256/${validation.validationIdentity}.json`,
    loaderPolicyIri: `${origin}/ontology/cache/policies/sha256/${resolution.loaderProfileFingerprint}.json`,
  });
  const projection = { ...resolution };
  delete projection.resolutionIdentity;
  resolution.resolutionIdentity = identity("resolution", projection);
  const version = {
    schemaVersion: 1,
    kind: "source-version",
    sourceVersionIdentity,
    sourceKey,
    requestedDocumentIri,
    artifactSha256,
    artifactByteLength: bytes.length,
    effectiveRetrievalIri: parserDocumentIri,
    parserDocumentIri,
  };
  const binding = {
    sourceVersionIdentity,
    resolutionIdentity: resolution.resolutionIdentity,
    validationIdentity: validation.validationIdentity,
    artifactSha256,
    artifactByteLength: bytes.length,
    artifactIri: resolution.artifactIri,
    resolutionIri: `${origin}/ontology/cache/resolutions/sha256/${resolution.resolutionIdentity}.json`,
    versionIri: `${origin}/ontology/cache/versions/sha256/${sourceVersionIdentity}.json`,
    validationIri: resolution.validationIri,
  };
  evidence.set(new URL(binding.resolutionIri).pathname, resolution);
  evidence.set(new URL(binding.versionIri).pathname, version);
  evidence.set(new URL(binding.validationIri).pathname, validation);
  evidence.set(
    new URL(resolution.loaderPolicyIri).pathname,
    example("loader-policy"),
  );
  evidence.set(new URL(binding.artifactIri).pathname, bytes);
  const pointer = {
    ...example("source-current"),
    requestedDocumentIri,
    sourceKey,
    generation,
    currentBinding: binding,
    freshUntil: freshDate,
    nextCheckAllowedAt: freshDate,
  };
  return { pointer, binding, resolution, bytes };
}

try {
  execFileSync(
    openssl,
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      join(scratch, "key.pem"),
      "-out",
      join(scratch, "cert.pem"),
    ],
    { windowsHide: true, stdio: "pipe" },
  );
  server = createServer(
    {
      key: await readFile(join(scratch, "key.pem")),
      cert: await readFile(join(scratch, "cert.pem")),
    },
    async (request, response) => {
      const url = new URL(request.url, serviceOrigin);
      const kind = fixtureRequestKind(request.method, url.pathname);
      response.setHeader("access-control-allow-origin", "*");
      response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
      response.setHeader(
        "access-control-allow-headers",
        "content-type, x-amz-content-sha256",
      );
      response.setHeader(
        "access-control-expose-headers",
        "location, retry-after, etag",
      );
      response.setHeader("cache-control", "no-store");
      const json = (value, status = 200, headers = {}) => {
        response
          .writeHead(status, { "content-type": "application/json", ...headers })
          .end(JSON.stringify(value));
      };
      const redirect = (record) => {
        response
          .writeHead(303, {
            location: `${record.binding.artifactIri}?source=${record.pointer.sourceKey}&binding=${record.binding.resolutionIdentity}`,
          })
          .end();
      };
      try {
        const chunks = [];
        let length = 0;
        for await (const chunk of request) {
          length += chunk.length;
          assert(length <= 8192);
          chunks.push(chunk);
        }
        const bytes = Buffer.concat(chunks);
        const event = {
          kind,
          method: request.method,
          pathname: url.pathname,
          origin: url.origin,
          bodyLength: bytes.length,
        };
        requests.push(event);
        assert.equal(request.headers.cookie, undefined);
        assert.equal(request.headers.authorization, undefined);
        if (request.method === "OPTIONS") {
          response.writeHead(204).end();
          return;
        }
        if (request.method === "POST") {
          assert.equal(request.headers["x-amz-content-sha256"], hash(bytes));
          const body = JSON.parse(bytes);
          event.body = body;
          const entry = sources.get(hash(body.requestedDocumentIri));
          assert(entry, "Only fixture sources may be submitted");
          if (kind === "refresh") {
            assert.deepEqual(Object.keys(body).sort(), [
              "mode",
              "requestedDocumentIri",
            ]);
            assert.equal(
              url.pathname,
              `${materializationPath}/${entry.a.pointer.sourceKey}/refreshes`,
            );
            const pending = {
              ...example("refresh-pending"),
              sourceKey: entry.a.pointer.sourceKey,
              mode: body.mode,
              baselineBinding: entry.a.binding,
            };
            pending.statusIri = `${serviceOrigin}/ontology/materializations/${pending.sourceKey}/refreshes/${pending.refreshAttemptId}`;
            entry.pending = pending;
            json(pending, 202, {
              location: pending.statusIri,
              "retry-after": "0",
            });
          } else if (body.requestedDocumentIri === originalIri) {
            assert.equal(kind, "materialization");
            assert.deepEqual(body, { requestedDocumentIri: originalIri });
            const materializationId = entry.a.pointer.sourceKey;
            const statusIri = `${serviceOrigin}${materializationPath}/${materializationId}`;
            json(
              {
                ...example("pending-materialization"),
                materializationId,
                statusIri,
              },
              202,
              {
                location: statusIri,
                "retry-after": "0",
              },
            );
          } else {
            assert.equal(kind, "materialization");
            assert.deepEqual(body, { requestedDocumentIri: childIri });
            admitted.add(entry.a.pointer.sourceKey);
            redirect(entry.a);
          }
        } else if (kind === "catalog") {
          response
            .writeHead(200, { "content-type": "application/xml" })
            .end(
              '<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog"/>',
            );
        } else if (kind === "refreshStatus") {
          const key = url.pathname.split("/")[3];
          const entry = sources.get(key);
          const b = entry.b ?? entry.refreshed ?? entry.a;
          const { mode, sourceKey, statusIri, baselineBinding } = entry.pending;
          assert.equal(url.href, statusIri);
          json({
            ...example(entry.b ? "refresh-changed" : "refresh-unchanged"),
            mode,
            sourceKey,
            statusIri,
            baselineBinding,
            resultBinding: b.binding,
          });
        } else if (kind === "sourceStatus") {
          const key = url.pathname.split("/")[3];
          const entry = sources.get(key);
          if (!admitted.has(key)) {
            admitted.add(key);
            redirect(entry.a);
          } else if (entry.pending && confirmation === "withdrawn") {
            const value = example("error-unknown");
            value.error.code = "SOURCE_WITHDRAWN";
            json(value, 410);
          } else {
            redirect(
              entry.pending && confirmation === "offered" ? entry.b : entry.a,
            );
          }
        } else if (kind === "pointer") {
          const key = url.pathname.split("/").at(-1).replace(".json", "");
          const entry = sources.get(key);
          // Deliberately retain the old static pointer after refresh: explicit selection must win.
          if (!entry || !admitted.has(key)) {
            response.writeHead(404).end();
          } else {
            const pointer = entry.a.pointer;
            json(
              duePointer
                ? {
                    ...pointer,
                    freshUntil: pastDate,
                    nextCheckAllowedAt: pastDate,
                  }
                : pointer,
            );
          }
        } else if (records.has(url.pathname)) {
          const value = records.get(url.pathname);
          const bytes = Buffer.isBuffer(value)
            ? value
            : Buffer.from(JSON.stringify(value));
          const etag = `"${hash(bytes)}"`;
          response.setHeader(
            "cache-control",
            "public, max-age=0, must-revalidate",
          );
          response.setHeader("etag", etag);
          if (request.headers["if-none-match"] === etag) {
            receipt.conditionalResponses =
              (receipt.conditionalResponses ?? 0) + 1;
            response.writeHead(304).end();
          } else {
            response
              .writeHead(200, {
                "content-type": Buffer.isBuffer(value)
                  ? "application/octet-stream"
                  : "application/json",
              })
              .end(bytes);
          }
        } else {
          response.writeHead(404).end();
        }
      } catch (error) {
        receipt.errors.push(error.message);
        response.writeHead(500).end();
      }
    },
  );
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  serviceOrigin = `https://localhost:${server.address().port}`;
  const rootA = representation(rootText, originalIri, documentIri, 1);
  const rootB = representation(
    rootText + "<#Other> a owl:Class .\n",
    originalIri,
    documentIri,
    2,
  );
  const child = representation(
    childText,
    childIri,
    targetWithoutFragment(childIri),
    1,
  );
  const refreshedChild = representation(
    childText,
    childIri,
    targetWithoutFragment(childIri),
    2,
  );
  sources.set(rootA.pointer.sourceKey, { a: rootA, b: rootB });
  sources.set(child.pointer.sourceKey, { a: child, refreshed: refreshedChild });
  const workloads = [2000, 10000].map((count) => {
    const iri = `https://workload.example.test/workload-${count}.ttl`;
    const declarations = Array.from(
      { length: count },
      (_, index) =>
        `<#C${index}> a owl:Class${index === 0 ? "" : ` ; <http://www.w3.org/2000/01/rdf-schema#subClassOf> <#C${Math.floor((index - 1) / 4)}>`} .`,
    ).join("\n");
    const value = representation(
      `@prefix owl: <http://www.w3.org/2002/07/owl#> .\n<> a owl:Ontology .\n${declarations}\n`,
      iri,
      iri,
      1,
    );
    sources.set(value.pointer.sourceKey, { a: value });
    admitted.add(value.pointer.sourceKey);
    return { count, iri, bytes: value.bytes };
  });
  // The browser proxy refuses every external connection. Loopback HTTPS remains
  // native because Playwright routing can answer preflights before they reach the fixture.
  const directHosts = new Map([
    [new URL(originalIri).host + ":443", "directRoot"],
    [new URL(childIri).host + ":443", "directChild"],
  ]);
  proxy = createProxyServer((_request, response) =>
    response.writeHead(502).end(),
  );
  proxy.on("connect", (request, socket) => {
    const kind = directHosts.get(request.url);
    if (kind) requests.push({ kind, method: "CONNECT" });
    socket.end(
      "HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
    );
  });
  await new Promise((done) => proxy.listen(0, "127.0.0.1", done));
  browser = await playwright[engine].launch({
    headless: true,
    proxy: {
      server: `http://127.0.0.1:${proxy.address().port}`,
      bypass: "localhost,127.0.0.1,[::1]",
    },
    ...(executablePath ? { executablePath } : {}),
  });
  receipt.executablePath =
    executablePath ?? playwright[engine].executablePath();
  receipt.version = browser.version();
  const unapprovedRecords = new Map();
  const unapprovedRoot = representation(
    directRootText,
    originalIri,
    documentIri,
    1,
    ONTOLOGY_CACHE_CONFIGURATION.serviceOrigin,
    unapprovedRecords,
  );
  assert(
    !ONTOLOGY_CACHE_CONFIGURATION.approvedPolicyFingerprints.includes(
      unapprovedRoot.resolution.loaderProfileFingerprint,
    ),
    "The synthetic policy must be unapproved by the shipped composition",
  );
  await qualifyCacheCompositions(browser, {
    baseUrl,
    originalIri,
    rootText: directRootText,
    childIri,
    childText,
    configuration: ONTOLOGY_CACHE_CONFIGURATION,
    canonicalJson: await readFile(
      new URL("../src/canonical-examples/foaf.json", import.meta.url),
    ),
    unapprovedRoot,
    unapprovedRecords,
    providerError: example("error-unknown"),
    receipt,
  });

  const workloadRoutes = new Map(
    workloads.map((entry) => [entry.iri, entry.bytes]),
  );
  const pageOptions = {
    baseUrl,
    errors: receipt.errors,
    localOrigins: [serviceOrigin],
    proxiedOrigins: [new URL(originalIri).origin, new URL(childIri).origin],
  };
  const workloadOptions = {
    ...pageOptions,
    async intercept(route, url) {
      if (workloadRoutes.has(url.href)) {
        await route.fulfill({
          body: workloadRoutes.get(url.href),
          contentType: "text/turtle",
          headers: { "access-control-allow-origin": "*" },
        });
        return true;
      }
      return false;
    },
  };
  let { context, page } = await openCacheBrowserPage(browser, pageOptions);
  async function resetCachePage(configuration, options = pageOptions) {
    await context.close();
    ({ context, page } = await openCacheBrowserPage(browser, options));
    await composeCacheBrowser(page, configuration);
  }
  try {
    const configuration = {
      enabled: true,
      serviceOrigin,
      catalogIri: serviceOrigin + catalogPath,
      approvedPolicyFingerprints: [rootA.resolution.loaderProfileFingerprint],
    };
    await composeCacheBrowser(page, configuration);
    const observations = [];
    const requestKinds = [
      "catalog",
      "pointer",
      "directRoot",
      "directChild",
      "materialization",
      "refresh",
      "preflight",
      "sourceStatus",
      "refreshStatus",
      "artifact",
      "evidence",
    ];
    let nextRequest = 0;
    function observe(name, expectedCounts, details = {}) {
      const recent = requests.slice(nextRequest);
      nextRequest = requests.length;
      const counters = Object.fromEntries(
        requestKinds.map((kind) => [
          kind,
          recent.filter((request) => request.kind === kind).length,
        ]),
      );
      for (const [kind, expected] of Object.entries(expectedCounts)) {
        assert.equal(counters[kind], expected, name + " " + kind);
      }
      const postBodies = recent
        .filter((request) => request.method === "POST")
        .map(({ body }) => body);
      observations.push({ name, counters, postBodies, ...details });
      return recent;
    }

    const open = async () => {
      assert.equal(
        await openBrowserSource(page, {
          kind: "ontology-document-iri",
          documentIri: originalIri,
        }),
        null,
      );
      return cacheBrowserGraph(page, ["Thing", "Child", "Other"]);
    };
    const first = await open();
    assert.deepEqual(first.matches, [1, 1, 0]);
    assert.deepEqual(
      new Set(first.documents.map(({ documentIri }) => documentIri)),
      new Set([documentIri, targetWithoutFragment(childIri)]),
    );
    assert.deepEqual(
      first.state.source.cache.sources
        .map((source) => source.requestedDocumentIri)
        .sort(),
      [originalIri, childIri].sort(),
    );
    const cold = observe("Cold root and relative import", {
      catalog: 1,
      pointer: 2,
      directRoot: 1,
      directChild: 1,
      materialization: 2,
      refresh: 0,
      sourceStatus: 1,
      artifact: 2,
    });
    assert(
      cold.some(
        ({ kind, pathname }) =>
          kind === "preflight" && pathname === materializationPath,
      ),
    );
    const redirects = cold.filter(({ kind }) => kind === "artifact");
    assert(
      redirects.every(
        ({ method, origin, bodyLength }) =>
          method === "GET" && origin === serviceOrigin && bodyLength === 0,
      ),
    );
    assert(
      redirects.some(
        ({ pathname }) =>
          pathname === new URL(child.binding.artifactIri).pathname,
      ),
    );
    observations.at(-1).artifactRequests = redirects;

    await open();
    const warm = await open();
    assert.deepEqual(warm.matches, [1, 1, 0]);
    observe("Fresh warm root and import", {
      catalog: 2,
      pointer: 4,
      directRoot: 0,
      directChild: 0,
      materialization: 0,
      refresh: 0,
    });

    const graphState = () =>
      cacheBrowserGraph(page, ["Thing", "Child", "Other"]);
    async function checkForUpdate() {
      const overview = await openCacheOverview(page);
      assert(await overview.status.isVisible());
      assert(await overview.check.isVisible());
      assert(await overview.check.isEnabled());
      assert(await overview.apply.isHidden());
      await overview.check.click();
      await page.waitForFunction(
        () =>
          globalThis.cacheBrowser.controller.getState().source?.cache
            ?.status === "update-available",
      );
      assert(await overview.apply.isVisible());
      assert(await overview.apply.isEnabled());
      return overview;
    }
    function verifyRefreshBodies(recent, mode) {
      const posted = recent
        .filter(({ kind }) => kind === "refresh")
        .map(({ body }) => body)
        .sort((a, b) =>
          a.requestedDocumentIri.localeCompare(b.requestedDocumentIri),
        );
      assert.deepEqual(
        posted,
        [childIri, originalIri]
          .sort((a, b) => a.localeCompare(b))
          .map((requestedDocumentIri) => ({ requestedDocumentIri, mode })),
      );
    }

    const before = await graphState();
    const overview = await checkForUpdate();
    const offered = await graphState();
    assert.deepEqual(offered.matches, before.matches);
    assert.equal(offered.state.loadGeneration, before.state.loadGeneration);
    const manual = observe("Overview Check retains the accepted graph", {
      catalog: 0,
      pointer: 0,
      materialization: 0,
      refresh: 2,
      refreshStatus: 2,
      sourceStatus: 0,
    });
    verifyRefreshBodies(manual, "check-now");
    await overview.apply.click();
    await page.waitForFunction((generation) => {
      const { controller } = globalThis.cacheBrowser;
      const state = controller.getState();
      return (
        state.status === "ready" &&
        state.loadGeneration > generation &&
        controller.findOntologyElements({ query: "Other" }).matches.length === 1
      );
    }, offered.state.loadGeneration);
    const applied = await graphState();
    assert.deepEqual(applied.matches, [1, 1, 1]);
    assert.equal(
      applied.state.loadGeneration,
      offered.state.loadGeneration + 1,
    );
    await overview.dialog.waitFor({ state: "hidden" });
    observe(
      "Overview Apply verifies the offer and supersedes stale discovery",
      {
        catalog: 0,
        pointer: 0,
        materialization: 0,
        refresh: 0,
        sourceStatus: 1,
      },
      {
        previousGeneration: offered.state.loadGeneration,
        acceptedGeneration: applied.state.loadGeneration,
      },
    );
    const appliedOverview = await openCacheOverview(page);
    assert(await appliedOverview.status.isVisible());
    assert(await appliedOverview.apply.isHidden());
    await page.screenshot({ path: join(output, "cache-source.png") });
    await appliedOverview.dialog
      .getByRole("button", { name: "Close overview" })
      .click();

    for (const [outcome, code] of [
      ["superseded", "CACHE_OFFER_SUPERSEDED"],
      ["withdrawn", "SOURCE_WITHDRAWN"],
    ]) {
      await resetCachePage(configuration);
      const baseline = await open();
      assert.deepEqual(baseline.matches, [1, 1, 0]);
      const offer = await checkForUpdate();
      observe("Offer before " + outcome, {
        materialization: 0,
        refresh: 2,
        refreshStatus: 2,
      });
      confirmation = outcome;
      await offer.apply.click();
      await page.waitForFunction(
        (code) =>
          globalThis.cacheBrowser.controller.getState().source?.cache
            ?.updateFailure?.code === code,
        code,
      );
      const retained = await graphState();
      assert.equal(retained.state.status, "ready");
      assert.equal(
        retained.state.loadGeneration,
        baseline.state.loadGeneration,
      );
      assert.deepEqual(retained.matches, baseline.matches);
      assert(await offer.dialog.isVisible());
      assert(await offer.apply.isHidden());
      await offer.dialog
        .getByRole("button", { name: "Close overview" })
        .click();
      observe(
        "Rejected " + outcome + " offer preserves the graph",
        {
          catalog: 0,
          pointer: 0,
          materialization: 0,
          refresh: 0,
          sourceStatus: 1,
        },
        { code, loadGeneration: retained.state.loadGeneration },
      );
      confirmation = "offered";
    }

    await resetCachePage(configuration);
    const baseline = await open();
    const editOffer = await checkForUpdate();
    observe("Offer before edit", {
      materialization: 0,
      refresh: 2,
      refreshStatus: 2,
    });
    await page.evaluate(async () => {
      const { controller } = globalThis.cacheBrowser;
      const { loadGeneration, documentRevision } = controller.getState();
      await controller.editOntologyMetadata({
        loadGeneration,
        documentRevision,
        changes: { version: "fixture-edit" },
      });
    });
    const edited = await graphState();
    assert.equal(edited.state.status, "ready");
    assert.equal(edited.state.loadGeneration, baseline.state.loadGeneration);
    assert.equal(
      edited.state.documentRevision,
      baseline.state.documentRevision + 1,
    );
    assert.deepEqual(edited.matches, baseline.matches);
    assert(await editOffer.apply.isDisabled());
    assert(await editOffer.check.isDisabled());
    assert.match(await editOffer.status.textContent(), /has edits/u);
    observe("An edit expires the offer and preserves the graph", {
      catalog: 0,
      pointer: 0,
      materialization: 0,
      refresh: 0,
      sourceStatus: 0,
    });
    await editOffer.dialog
      .getByRole("button", { name: "Close overview" })
      .click();
    await resetCachePage(configuration);
    duePointer = true;
    const due = await open();
    await page.waitForFunction(
      () =>
        globalThis.cacheBrowser.controller.getState().source?.cache?.status ===
        "update-available",
    );
    const refreshed = await graphState();
    assert.equal(refreshed.state.loadGeneration, due.state.loadGeneration);
    assert.deepEqual(refreshed.matches, [1, 1, 0]);
    const automatic = observe(
      "A due pointer checks in the background and retains the graph",
      {
        catalog: 1,
        pointer: 2,
        directRoot: 0,
        directChild: 0,
        materialization: 0,
        refresh: 2,
        refreshStatus: 2,
      },
    );
    verifyRefreshBodies(automatic, "if-due");
    duePointer = false;
    receipt.httpCache304 = {
      observedResponses: receipt.conditionalResponses ?? 0,
      scope:
        "Controlled loopback HTTPS and the browser HTTP cache. CDN cache behavior requires a deployment observation.",
    };
    receipt.checks.push({
      composition:
        "isolated synthetic HTTPS provider and approved synthetic policy through the application and development worker",
      observations,
    });

    receipt.workloads = [];
    for (const workload of workloads) {
      const result = [];
      for (const enabled of [false, true]) {
        await resetCachePage(
          enabled ? configuration : { enabled: false },
          workloadOptions,
        );
        result.push(
          await page.evaluate(
            async ({ count, iri, enabled }) => {
              const { controller } = globalThis.cacheBrowser;
              const start = performance.now();
              await controller.loadOntology(
                { source: { kind: "ontology-document-iri", documentIri: iri } },
                { useAutomaticNodesShown: true },
              );
              return {
                enabled,
                elapsedMs: performance.now() - start,
                eligible:
                  controller.getState().nodeCountStatus.eligibleNodeCount,
                matches: controller.findOntologyElements({
                  query: "C" + (count - 1),
                }).matches.length,
                parserIri: controller.getOriginalSources()[0].documentIri,
              };
            },
            { count: workload.count, iri: workload.iri, enabled },
          ),
        );
      }
      for (const sample of result) {
        assert.equal(sample.eligible, workload.count);
        assert.equal(sample.matches, 1);
        assert.equal(sample.parserIri, workload.iri);
        assert(sample.elapsedMs < 60000);
      }
      receipt.workloads.push({
        count: workload.count,
        results: result,
        qualification:
          "Controlled direct/cache modes, same semantic count and origin context, functional desktop deadline",
      });
    }
  } finally {
    await context.close();
  }
  receipt.fetchRedirectObservation =
    await observeBrowserFetchRedirects(browser);
  assert.deepEqual(receipt.errors, []);
  receipt.status = "PASS";
} catch (error) {
  receipt.status = "FAIL";
  receipt.errors.push(error.stack ?? error.message);
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  if (proxy) {
    proxy.closeAllConnections();
    await new Promise((done) => proxy.close(done));
  }
  // This directory is created and owned solely by this invocation; remove its short-lived key/cert.
  assert(
    resolve(scratch).startsWith(
      resolve(tmpdir()) + "\\webvowl-cache-browser-",
    ) ||
      resolve(scratch).startsWith(
        resolve(tmpdir()) + "/webvowl-cache-browser-",
      ),
  );
  await rm(scratch, { recursive: true });
  await writeFile(
    join(output, "result.json"),
    JSON.stringify(receipt, null, 2) + "\n",
  );
  process.stdout.write(
    `${engine}: ${receipt.status}; ${receipt.checks.length} cache browser checks\n`,
  );
  if (receipt.status !== "PASS") {
    process.stderr.write(receipt.errors.join("\n") + "\n");
  }
}
