import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, x-amz-content-sha256",
  "access-control-allow-methods": "GET, POST, OPTIONS",
};
const materializations = "/ontology/materializations";
const requestKinds = [
  "catalog",
  "pointer",
  "directRoot",
  "directChild",
  "directCanonical",
  "materialization",
  "refresh",
  "evidence",
];
const sourceKey = (iri) => createHash("sha256").update(iri).digest("hex");
const requestTarget = (iri) => {
  const url = new URL(iri);
  url.hash = "";
  return url.href;
};

/** Open the development entry under the browser's loopback-only launch proxy. */
export async function openCacheBrowserPage(
  browser,
  { baseUrl, localOrigins = [], proxiedOrigins = [], intercept, errors },
) {
  const appUrl = new URL(baseUrl);
  const origins = new Set([appUrl.origin, ...localOrigins]);
  for (const origin of origins) {
    const url = new URL(origin);
    assert(["http:", "https:"].includes(url.protocol));
    assert(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  }
  assert.equal(appUrl.username + appUrl.password, "");
  assert.equal(
    appUrl.search + appUrl.hash,
    "",
    "Start with the ordinary FOAF location",
  );
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
    viewport: { width: 1440, height: 900 },
  });
  try {
    if (intercept) {
      await context.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        try {
          if (await intercept(route, url)) {
            return;
          }
          if (origins.has(url.origin)) {
            await route.continue();
            return;
          }
          throw new Error(
            `Unexpected ${request.method()} destination ${url.origin}`,
          );
        } catch (error) {
          errors.push(error.message);
          await route.abort().catch(() => {});
        }
      });
    }
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("response", (response) => {
      const url = new URL(response.url());
      if (
        url.origin === appUrl.origin &&
        response.request().resourceType() === "script" &&
        response.status() >= 400
      ) {
        errors.push(
          `Application script ${url.pathname} returned ${response.status()}`,
        );
      }
    });
    const requests = [];
    const observedOrigins = new Set([...origins, ...proxiedOrigins]);
    page.on("request", (request) => {
      const url = new URL(request.url());
      requests.push(url.pathname);
      if (!intercept && !observedOrigins.has(url.origin)) {
        errors.push(`Unexpected ${request.method()} destination ${url.origin}`);
      }
    });
    await page.goto(appUrl.href, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      const entry = [...globalThis.document.scripts].find(
        (script) =>
          script.src && new URL(script.src).pathname.endsWith("/main.js"),
      );
      const { application } = await import(entry.src);
      globalThis.cacheBrowser = {
        application,
        controller: application.getWebVowlController(),
        compositionUrl: new URL("app/js/canonicalApplication.js", entry.src)
          .href,
      };
    });
    await cacheBrowserReady(page);
    return { context, page, requests };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export async function cacheBrowserReady(page, afterGeneration = 0) {
  await page.waitForFunction((generation) => {
    const state = globalThis.cacheBrowser.controller.getState();
    return (
      state.status === "error" ||
      (state.status === "ready" && state.loadGeneration > generation)
    );
  }, afterGeneration);
  assert.equal((await cacheBrowserGraph(page)).state.status, "ready");
}

/** Recompose the fixture's page only. The shipped observation never calls this seam. */
export async function composeCacheBrowser(page, configuration) {
  await page.evaluate(async (configuration) => {
    const current = globalThis.cacheBrowser;
    current.application.dispose();
    const { createCanonicalWebVowlApplication } = await import(
      current.compositionUrl
    );
    const application = createCanonicalWebVowlApplication({
      ontologyLoadingConfiguration: configuration,
    });
    Object.assign(current, {
      application,
      controller: application.getWebVowlController(),
    });
    await application.initialize();
  }, configuration);
  await cacheBrowserReady(page);
}

export function openBrowserSource(page, source) {
  return page.evaluate(async (source) => {
    const { controller } = globalThis.cacheBrowser;
    try {
      await controller.loadOntology({ source });
      return null;
    } catch (error) {
      return error.stack ?? `${error.code ?? error.name}: ${error.message}`;
    }
  }, source);
}

export function cacheBrowserGraph(page, queries = []) {
  return page.evaluate((queries) => {
    const { controller } = globalThis.cacheBrowser;
    const state = controller.getState();
    return {
      state,
      documents:
        state.status === "ready" ? controller.getOriginalSources() : [],
      matches: queries.map(
        (query) => controller.findOntologyElements({ query }).matches.length,
      ),
    };
  }, queries);
}

/** Open the user-facing Overview and prove the controls are uniquely mounted. */
export async function openCacheOverview(page) {
  const invoker = page.locator("#ontology-overview-open");
  assert.equal(await invoker.count(), 1);
  await page.locator("#ontology-menu-open").click();
  await invoker.click();
  const dialog = page.locator("#ontology-overview-dialog");
  assert(await dialog.isVisible());
  const status = page.locator("#ontology-overview-source-status");
  const check = page.locator("#ontology-overview-check-sources");
  const apply = page.locator("#ontology-overview-apply-sources");
  for (const control of [status, check, apply]) {
    assert.equal(await control.count(), 1);
  }
  return { dialog, status, check, apply };
}

async function assertNoSourceActions(page) {
  const { dialog, status, check, apply } = await openCacheOverview(page);
  for (const control of [status, check, apply]) {
    assert(await control.isHidden());
  }
  await dialog.getByRole("button", { name: "Close overview" }).click();
}

const owlSource = (documentIri) => ({
  kind: "ontology-document-iri",
  documentIri,
});

/** Exercise the shipped entry and the explicit disabled composition with the same direct fixture. */
export async function qualifyCacheCompositions(
  browser,
  {
    baseUrl,
    configuration,
    originalIri,
    rootText,
    childIri,
    childText,
    canonicalJson,
    unapprovedRoot,
    unapprovedRecords,
    providerError,
    receipt,
  },
) {
  const canonicalIri = new URL("./example.json", originalIri).href;
  const direct = new Map([
    [
      requestTarget(originalIri),
      { kind: "directRoot", body: rootText, contentType: "text/turtle" },
    ],
    [
      requestTarget(childIri),
      { kind: "directChild", body: childText, contentType: "text/turtle" },
    ],
    [
      canonicalIri,
      {
        kind: "directCanonical",
        body: canonicalJson,
        contentType: "application/json",
      },
    ],
  ]);
  const pointerPaths = new Map(
    [originalIri, childIri].map((iri) => [
      `/ontology/cache/provenance/sources/${sourceKey(iri)}.json`,
      iri,
    ]),
  );
  const events = [];
  let unapproved = false;
  let cancellation;
  async function intercept(route, url) {
    const request = route.request();
    const method = request.method();
    const source = direct.get(requestTarget(url));
    if (source) {
      events.push({ kind: source.kind });
      assert.equal(method, "GET");
      const headers = await request.allHeaders();
      assert.equal(headers.cookie, undefined);
      assert.equal(headers.authorization, undefined);
      if (source.outcome === "cancel") {
        cancellation.started.resolve();
        await cancellation.release.promise;
        await route.abort().catch(() => {});
        cancellation.finished.resolve();
      } else if (source.outcome === "unreadable") {
        await route.abort();
      } else if (source.outcome === "404") {
        await route.fulfill({ status: 404, headers: cors });
      } else {
        await route.fulfill({
          body: source.body,
          contentType: source.contentType,
          headers: cors,
        });
      }
      return true;
    }
    if (url.origin !== configuration.serviceOrigin) {
      return false;
    }
    const headers = await request.allHeaders();
    assert.equal(headers.cookie, undefined);
    assert.equal(headers.authorization, undefined);
    if (method === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
    } else if (method === "GET" && url.href === configuration.catalogIri) {
      events.push({ kind: "catalog" });
      await route.fulfill({
        contentType: "application/xml",
        body: '<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog"/>',
        headers: cors,
      });
    } else if (method === "GET" && pointerPaths.has(url.pathname)) {
      const iri = pointerPaths.get(url.pathname);
      assert.equal(url.search, "");
      events.push({ kind: "pointer", sourceKey: sourceKey(iri) });
      await route.fulfill(
        unapproved && iri === originalIri
          ? {
              json: unapprovedRoot.pointer,
              headers: cors,
            }
          : { status: 404, headers: cors },
      );
    } else if (method === "GET" && unapprovedRecords.has(url.pathname)) {
      events.push({ kind: "evidence", pathname: url.pathname });
      const record = unapprovedRecords.get(url.pathname);
      await route.fulfill(
        Buffer.isBuffer(record)
          ? { body: record, headers: cors }
          : { json: record, headers: cors },
      );
    } else if (
      method === "POST" &&
      (url.pathname === materializations || url.pathname.endsWith("/refreshes"))
    ) {
      const kind =
        url.pathname === materializations ? "materialization" : "refresh";
      events.push({ kind, body: request.postDataJSON() });
      await route.fulfill({ status: 404, json: providerError, headers: cors });
    } else {
      throw new Error(
        `Unexpected configured-endpoint ${method} ${url.pathname}`,
      );
    }
    return true;
  }

  let nextEvent = 0;
  const observations = [];
  function observe(name, expectedCounts, expectedBodies = []) {
    const recent = events.slice(nextEvent);
    nextEvent = events.length;
    const counters = Object.fromEntries(
      requestKinds.map((kind) => [
        kind,
        recent.filter((event) => event.kind === kind).length,
      ]),
    );
    assert.deepEqual(
      counters,
      {
        ...Object.fromEntries(requestKinds.map((kind) => [kind, 0])),
        ...expectedCounts,
      },
      name,
    );
    const postBodies = recent.flatMap((event) =>
      event.body ? [event.body] : [],
    );
    assert.deepEqual(postBodies, expectedBodies, name);
    const observed = { name, counters, postBodies };
    observations.push(observed);
    return observed;
  }

  const pageOptions = {
    baseUrl,
    intercept,
    errors: receipt.errors,
  };
  let { context, page, requests } = await openCacheBrowserPage(
    browser,
    pageOptions,
  );
  try {
    assert(requests.some((pathname) => pathname.endsWith("/foaf.json")));
    assert(
      !requests.some((pathname) =>
        /\/(?:ontologyMaterializationClient|ontologyCacheValidators|cachedOntologySourceAcquisition)\b/u.test(
          pathname,
        ),
      ),
    );
    await assertNoSourceActions(page);
    const startup = observe("Packaged FOAF", {});
    receipt.checks.push({
      composition: "ordinary application entry with packaged FOAF",
      observations: [startup],
    });
    observations.length = 0;

    const openRoot = () => openBrowserSource(page, owlSource(originalIri));
    async function assertDirectGraph() {
      assert.equal(await openRoot(), null);
      const graph = await cacheBrowserGraph(page, ["Thing", "Child"]);
      assert.equal(graph.documents.length, 2);
      assert.deepEqual(graph.matches, [1, 1]);
      assert.equal(graph.state.source.cache, undefined);
      await assertNoSourceActions(page);
    }
    async function localFile({ imports = false, childReadable = true } = {}) {
      const { state } = await cacheBrowserGraph(page);
      const importClause = imports ? ` ; owl:imports <${childIri}>` : "";
      const buffer = Buffer.from(
        `@prefix owl: <http://www.w3.org/2002/07/owl#> .\n<urn:fixture:local-root> a owl:Ontology${importClause} .\n<urn:fixture:PrivateLocalClass> a owl:Class .\n`,
      );
      await page.locator("#file-converter-input").setInputFiles({
        name: "cache-local-root.ttl",
        mimeType: "text/turtle",
        buffer,
      });
      await cacheBrowserReady(page, state.loadGeneration);
      const graph = await cacheBrowserGraph(page, [
        "PrivateLocalClass",
        "Child",
      ]);
      const childCount = Number(imports && childReadable);
      assert.equal(graph.documents.length, 1 + childCount);
      assert.deepEqual(graph.matches, [1, childCount]);
    }

    await assertDirectGraph();
    observe("Readable remote root and child", {
      catalog: 1,
      pointer: 2,
      directRoot: 1,
      directChild: 1,
    });
    unapproved = true;
    const beforePolicy = events.length;
    await assertDirectGraph();
    assert.deepEqual(
      events
        .slice(beforePolicy)
        .filter(({ kind }) => kind === "evidence")
        .map(({ pathname }) => pathname),
      [new URL(unapprovedRoot.binding.resolutionIri).pathname],
    );
    observe("Unapproved policy falls back before binding or artifact reads", {
      catalog: 1,
      pointer: 2,
      directRoot: 1,
      directChild: 1,
      evidence: 1,
    });
    unapproved = false;

    const root = direct.get(requestTarget(originalIri));
    const child = direct.get(requestTarget(childIri));
    root.outcome = "404";
    assert(await openRoot());
    observe("Readable HTTP failure", { catalog: 1, pointer: 1, directRoot: 1 });
    root.outcome = "unreadable";
    assert(await openRoot());
    observe(
      "Unreadable remote root",
      { catalog: 1, pointer: 1, directRoot: 1, materialization: 1 },
      [{ requestedDocumentIri: originalIri }],
    );
    root.outcome = undefined;
    child.outcome = "unreadable";
    assert.equal(await openRoot(), null);
    assert.deepEqual(
      (await cacheBrowserGraph(page, ["Thing", "Child"])).matches,
      [1, 0],
    );
    observe(
      "Unreadable child of remote root",
      {
        catalog: 1,
        pointer: 2,
        directRoot: 1,
        directChild: 1,
        materialization: 1,
      },
      [{ requestedDocumentIri: childIri }],
    );
    child.outcome = undefined;

    assert.equal(
      await openBrowserSource(page, {
        kind: "vowl-json-url",
        url: canonicalIri,
      }),
      null,
    );
    observe("Remote canonical JSON", { directCanonical: 1 });
    root.outcome = "cancel";
    cancellation = {
      started: Promise.withResolvers(),
      release: Promise.withResolvers(),
      finished: Promise.withResolvers(),
    };
    const pending = openRoot();
    try {
      await Promise.race([
        cancellation.started.promise,
        pending.then(() => {
          throw new Error(
            "Load settled before reaching the cancellable direct request",
          );
        }),
      ]);
      const beforeCancel = events.length;
      const result = await page.evaluate(() =>
        globalThis.cacheBrowser.controller.cancelOntologyLoad(),
      );
      assert.equal(result.isCancellationRequested, true);
      cancellation.release.resolve();
      assert(await pending);
      await cancellation.finished.promise;
      assert.equal(
        events.length,
        beforeCancel,
        "No additional external request after cancellation",
      );
      assert.equal(
        (await cacheBrowserGraph(page)).state.source.kind,
        "vowl-json-url",
      );
    } finally {
      cancellation.release.resolve();
    }
    observe("Cancellation during direct acquisition", {
      catalog: 1,
      pointer: 1,
      directRoot: 1,
    });
    root.outcome = undefined;

    await localFile();
    observe("Local OWL file without imports", {});
    await localFile({ imports: true });
    observe("Local OWL file with readable remote child", {
      catalog: 1,
      pointer: 1,
      directChild: 1,
    });
    child.outcome = "unreadable";
    await localFile({ imports: true, childReadable: false });
    observe(
      "Local OWL file with unreadable remote child",
      { catalog: 1, pointer: 1, directChild: 1, materialization: 1 },
      [{ requestedDocumentIri: childIri }],
    );
    child.outcome = undefined;
    receipt.checks.push({
      composition:
        "shipped application entry with configured origin, loader-policy pins and intercepted responses",
      observations: observations.splice(0),
    });

    await context.close();
    ({ context, page } = await openCacheBrowserPage(browser, pageOptions));
    await composeCacheBrowser(page, { enabled: false });
    await assertDirectGraph();
    observe("Same remote root and child", { directRoot: 1, directChild: 1 });
    await localFile();
    observe("Local OWL file without imports", {});
    await localFile({ imports: true });
    observe("Local OWL file with remote child", { directChild: 1 });
    root.outcome = "unreadable";
    assert(await openRoot());
    observe("Same unreadable remote root", { directRoot: 1 });
    receipt.checks.push({
      composition: "explicit enabled=false direct-only composition",
      observations,
    });
  } finally {
    await context.close();
  }
}
