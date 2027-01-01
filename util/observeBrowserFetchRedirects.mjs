import assert from "node:assert/strict";
import { createServer } from "node:http";

const marker = "local fetch conformance marker";
const statuses = [303, 307, 308];

async function listen(server) {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}

/** Observe standardized Fetch redirect behavior with unrelated, disposable loopback traffic. */
export async function observeBrowserFetchRedirects(browser) {
  const observed = [];
  const recipient = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://127.0.0.1");
    if (pathname !== "/observe") {
      response.writeHead(404).end();
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    observed.push({
      method: request.method,
      body: Buffer.concat(chunks).toString("utf8"),
    });
    response.writeHead(200, { "access-control-allow-origin": "*" }).end("ok");
  });
  const recipientOrigin = await listen(recipient);
  const sender = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end("<!doctype html><title>Local Fetch observation</title>");
      return;
    }
    const status = statuses.find((value) => request.url === `/${value}`);
    if (request.method !== "POST" || status === undefined) {
      response.writeHead(404).end();
      return;
    }
    request.resume();
    response
      .writeHead(status, { location: recipientOrigin + "/observe" })
      .end();
  });
  let context;
  try {
    const senderOrigin = await listen(sender);
    const allowed = new Set([senderOrigin, recipientOrigin]);
    const unexpected = [];
    context = await browser.newContext({ serviceWorkers: "block" });
    await context.route("**/*", async (route) => {
      const { origin } = new URL(route.request().url());
      if (allowed.has(origin)) {
        await route.continue();
      } else {
        unexpected.push(origin);
        await route.abort();
      }
    });
    const page = await context.newPage();
    await page.goto(senderOrigin);
    const results = [];
    for (const status of statuses) {
      const finalUrl = await page.evaluate(
        async ({ status, marker }) => {
          const response = await fetch(`/${status}`, {
            method: "POST",
            body: marker,
            credentials: "omit",
          });
          if (!response.ok)
            throw new Error(`Redirect observation returned ${response.status}`);
          return response.url;
        },
        { status, marker },
      );
      assert.equal(finalUrl, recipientOrigin + "/observe");
      assert.equal(observed.length, results.length + 1);
      const last = observed.at(-1);
      assert.deepEqual(
        last,
        status === 303
          ? { method: "GET", body: "" }
          : { method: "POST", body: marker },
      );
      results.push({
        status,
        senderOrigin,
        recipientOrigin,
        method: last.method,
        bodyRepeated: last.body === marker,
      });
    }
    assert.deepEqual(unexpected, []);
    return {
      scope:
        "Standalone browser Fetch with a fixed unrelated marker and two loopback HTTP origins",
      results,
    };
  } finally {
    await context?.close();
    await close(sender);
    await close(recipient);
  }
}
