import { beforeAll, describe, expect, jest, test } from "@jest/globals";
import { canonicalControllerHarness } from "../../test/canonicalControllerHarness.js";

let registerWebMcpTools;

beforeAll(async () => {
  // The contracts module is loaded first so the adapter links against the same
  // instance the assertions below read.
  await import("./webMcpToolContracts.js");
  ({ registerWebMcpTools } = await import("./webMcpAdapter.js"));
});

const EXPECTED_TOOL_NAMES = Object.freeze([
  "load_ontology",
  "cancel_ontology_load",
  "get_ontology_summary",
  "find_ontology_elements",
  "reveal_ontology_neighborhood",
  "clear_ontology_neighborhood",
  "set_visualization_view",
  "export_visualization",
  "get_visualization_state",
  "get_visualization_arrangement",
  "set_visualization_arrangement",
  "select_visualization_element",
  "reset_visualization",
  "set_visualization_modes",
  "set_layout_distances",
  "get_ontology_element_details",
  "get_visualization_share_link",
]);

function createControllerDouble(overrides = {}) {
  return {
    getState: () => ({ loadGeneration: 1, status: "ready" }),
    loadOntology: async () => ({ loadGeneration: 2 }),
    cancelOntologyLoad: () => ({ isCancellationRequested: false }),
    getOntologySummary: () => ({ loadGeneration: 1 }),
    findOntologyElements: () => ({ loadGeneration: 1, matches: [] }),
    setVisualizationView: async () => ({ loadGeneration: 1 }),
    exportVisualization: async () => ({
      loadGeneration: 1,
      filename: "graph.svg",
    }),
    ...overrides,
  };
}

function createRegistrationHost({
  registerTool,
  modelContext,
  beforeAccept,
  onWithdrawal,
} = {}) {
  const registeredToolDefinitions = [];
  const registrationOptions = [];
  const activeTools = new Map();
  const defaultRegisterTool = jest.fn(
    async (toolDefinition, registrationOption) => {
      registeredToolDefinitions.push(toolDefinition);
      registrationOptions.push(registrationOption);
      await beforeAccept?.(toolDefinition);
      const { signal } = registrationOption;
      signal.throwIfAborted();
      activeTools.set(toolDefinition.name, toolDefinition);
      signal.addEventListener(
        "abort",
        () => {
          activeTools.delete(toolDefinition.name);
          onWithdrawal?.(toolDefinition);
        },
        { once: true },
      );
    },
  );
  // `null` means the document has no modelContext at all, which is what an
  // unsupported browser looks like.
  const documentObject =
    modelContext === null
      ? {}
      : {
          modelContext:
            modelContext === undefined
              ? { registerTool: registerTool ?? defaultRegisterTool }
              : modelContext,
        };
  const windowObject = {};
  windowObject.top = windowObject;
  return {
    documentObject,
    activeTools,
    registeredToolDefinitions,
    registrationOptions,
    registerTool: registerTool ?? defaultRegisterTool,
    windowObject,
  };
}

function startToolsForTest(overrides = {}) {
  const registrationHost = createRegistrationHost(overrides.host ?? {});
  const controller = createControllerDouble(overrides.controller ?? {});
  const consoleWarnings = [];
  const webMcpRegistration = registerWebMcpTools({
    controller,
    consoleObject: { warn: (message) => consoleWarnings.push(message) },
    documentObject: registrationHost.documentObject,
    windowObject: registrationHost.windowObject,
    ...(overrides.registrationOverrides ?? {}),
  });
  return {
    ...registrationHost,
    consoleWarnings,
    controller,
    webMcpRegistration,
  };
}

async function registerToolsForTest(overrides) {
  const fixture = startToolsForTest(overrides);
  await fixture.webMcpRegistration.whenRegistered;
  return fixture;
}

const sampleLoad = {
  source: { kind: "vowl-json-url", url: "https://example.test/m.json" },
};

describe("WebMCP tool registration", () => {
  test("registers every tool once on a supported top-level page", async () => {
    const { registeredToolDefinitions, webMcpRegistration } =
      await registerToolsForTest();

    expect(webMcpRegistration.isAvailable).toBe(true);
    expect(webMcpRegistration.availabilityReason).toBe("available");
    expect(
      registeredToolDefinitions.map((toolDefinition) => toolDefinition.name),
    ).toEqual(EXPECTED_TOOL_NAMES);
  });

  test("registers each tool in the host's imperative shape", async () => {
    const { registeredToolDefinitions, registrationOptions } =
      await registerToolsForTest();

    for (const toolDefinition of registeredToolDefinitions) {
      expect(Object.keys(toolDefinition).sort()).toEqual([
        "annotations",
        "description",
        "execute",
        "inputSchema",
        "name",
      ]);
      expect(typeof toolDefinition.execute).toBe("function");
    }
    // Every registration is bound to the page's own lifecycle, so disposing
    // the page withdraws them all.
    for (const registrationOption of registrationOptions) {
      expect(registrationOption.signal.aborted).toBe(false);
    }
  });

  test("reports an unsupported page rather than throwing", async () => {
    const { webMcpRegistration } = await registerToolsForTest({
      host: { modelContext: null },
    });

    expect(webMcpRegistration.isAvailable).toBe(false);
    expect(webMcpRegistration.availabilityReason).toBe("unsupported");
  });

  test("reports an unsupported page when the host cannot register a tool", async () => {
    const { webMcpRegistration } = await registerToolsForTest({
      host: { modelContext: {} },
    });

    expect(webMcpRegistration.isAvailable).toBe(false);
    expect(webMcpRegistration.availabilityReason).toBe("unsupported");
  });

  test("never reads the API on an embedded page", async () => {
    const registrationHost = createRegistrationHost();
    // An embedded page's window is not its own top, and this page does not
    // inspect or proxy the document that embeds it.
    registrationHost.windowObject.top = { different: true };

    const webMcpRegistration = registerWebMcpTools({
      controller: createControllerDouble(),
      documentObject: {
        get modelContext() {
          throw new Error("Embedded pages must leave the host untouched.");
        },
      },
      windowObject: registrationHost.windowObject,
    });
    await webMcpRegistration.whenRegistered;

    expect(webMcpRegistration.availabilityReason).toBe("not-top-level");
    expect(registrationHost.registeredToolDefinitions).toEqual([]);
  });

  test("leaves the page working when a registration is rejected", async () => {
    const { consoleWarnings, webMcpRegistration } = await registerToolsForTest({
      host: {
        registerTool: async () => {
          throw new Error("The host refused this tool.");
        },
      },
    });

    expect(webMcpRegistration.isAvailable).toBe(false);
    expect(webMcpRegistration.availabilityReason).toBe("registration-failed");
    // One bounded warning, and no retry loop.
    expect(consoleWarnings).toHaveLength(1);
  });

  test("registers once however many times initialization is awaited", async () => {
    const { registeredToolDefinitions, webMcpRegistration } =
      await registerToolsForTest();

    await webMcpRegistration.whenRegistered;
    await webMcpRegistration.whenRegistered;

    expect(registeredToolDefinitions).toHaveLength(EXPECTED_TOOL_NAMES.length);
  });
});

describe("WebMCP tool execution", () => {
  async function executeRegisteredTool(toolName, toolInput, executeOptions) {
    const registration = await registerToolsForTest();
    const toolDefinition = registration.registeredToolDefinitions.find(
      (candidateDefinition) => candidateDefinition.name === toolName,
    );
    const toolCallResult =
      executeOptions === undefined
        ? await toolDefinition.execute(toolInput)
        : await toolDefinition.execute(toolInput, executeOptions);
    return { registration, toolCallResult };
  }

  test("answers a call with the projected success envelope", async () => {
    const { toolCallResult } = await executeRegisteredTool(
      "get_ontology_summary",
      {},
    );

    expect(toolCallResult).toEqual({
      isSuccess: true,
      toolResult: {
        operation: "get_ontology_summary",
        loadGeneration: 1,
        isTruncated: false,
      },
    });
  });

  test("executes when the caller omits the options object entirely", async () => {
    const { toolCallResult } = await executeRegisteredTool(
      "find_ontology_elements",
      { query: "Person" },
      undefined,
    );

    expect(toolCallResult.isSuccess).toBe(true);
  });

  test("forwards the call's cancellation signal to the controller", async () => {
    const observedSignals = [];
    const registration = await registerToolsForTest({
      controller: {
        setVisualizationView: async (request, { signal } = {}) => {
          observedSignals.push(signal);
          return { loadGeneration: 1 };
        },
      },
    });
    const abortController = new AbortController();
    const toolDefinition = registration.registeredToolDefinitions.find(
      (candidateDefinition) =>
        candidateDefinition.name === "set_visualization_view",
    );

    await toolDefinition.execute(
      { layout: "resume" },
      { signal: abortController.signal },
    );

    expect(observedSignals).toEqual([abortController.signal]);
  });

  test("reports that no ontology is loaded rather than withdrawing the tool", async () => {
    const registration = await registerToolsForTest({
      controller: {
        getState: () => ({ loadGeneration: 0, status: "idle" }),
        getOntologySummary: () => {
          throw Object.assign(new Error("No ontology is currently loaded."), {
            code: "NO_ONTOLOGY",
            isRetryable: false,
          });
        },
      },
    });
    const toolDefinition = registration.registeredToolDefinitions.find(
      (candidateDefinition) =>
        candidateDefinition.name === "get_ontology_summary",
    );

    const toolCallResult = await toolDefinition.execute({});

    expect(toolCallResult).toEqual({
      isSuccess: false,
      error: {
        operation: "get_ontology_summary",
        code: "NO_ONTOLOGY",
        message: "No ontology is currently loaded.",
        isRetryable: false,
      },
    });
    // The surface a caller sees does not change with what is loaded.
    expect(registration.registeredToolDefinitions).toHaveLength(
      EXPECTED_TOOL_NAMES.length,
    );
  });

  test("projects a controller failure without its internals", async () => {
    const registration = await registerToolsForTest({
      controller: {
        exportVisualization: async () => {
          throw new TypeError("Cannot read /srv/app/token=abc123");
        },
      },
    });
    const toolDefinition = registration.registeredToolDefinitions.find(
      (candidateDefinition) =>
        candidateDefinition.name === "export_visualization",
    );

    const toolCallResult = await toolDefinition.execute({});

    expect(toolCallResult.error.code).toBe("TOOL_FAILED");
    expect(JSON.stringify(toolCallResult)).not.toContain("token=abc123");
  });
});

describe("WebMCP registration lifetime", () => {
  test("withdraws every registration when the page disposes it", async () => {
    const { registrationOptions, webMcpRegistration } =
      await registerToolsForTest();

    webMcpRegistration.dispose();

    for (const registrationOption of registrationOptions) {
      expect(registrationOption.signal.aborted).toBe(true);
    }
  });

  test("disposes the same however many times it is called", async () => {
    const { webMcpRegistration } = await registerToolsForTest();

    expect(() => {
      webMcpRegistration.dispose();
      webMcpRegistration.dispose();
    }).not.toThrow();
  });

  test("a later refusal withdraws the prefix and fences callbacks before host cleanup", async () => {
    const loadOntology = jest.fn(async () => ({ loadGeneration: 2 }));
    const cleanupCalls = [];
    let shouldReject = true;
    const fixture = await registerToolsForTest({
      controller: { loadOntology },
      host: {
        beforeAccept(definition) {
          if (shouldReject && definition.name === "find_ontology_elements") {
            throw new Error("Refused " + "x".repeat(300));
          }
        },
        onWithdrawal(definition) {
          if (definition.name === "load_ontology") {
            cleanupCalls.push(definition.execute(sampleLoad));
          }
        },
      },
    });
    expect(fixture.registeredToolDefinitions.map(({ name }) => name)).toEqual(
      EXPECTED_TOOL_NAMES.slice(0, 4),
    );
    expect(fixture.activeTools.size).toBe(0);
    expect(
      fixture.registrationOptions.every(({ signal }) => signal.aborted),
    ).toBe(true);
    expect(fixture.consoleWarnings).toEqual([
      "WebVOWL could not register its agent tools: Refused " + "x".repeat(192),
    ]);
    expect(fixture.webMcpRegistration.isAvailable).toBe(false);
    expect(fixture.webMcpRegistration.availabilityReason).toBe(
      "registration-failed",
    );
    expect(cleanupCalls).toHaveLength(1);
    expect(await cleanupCalls[0]).toMatchObject({
      isSuccess: false,
      error: { code: "TOOL_FAILED" },
    });
    expect(
      await fixture.registeredToolDefinitions[0].execute(sampleLoad),
    ).toMatchObject({ isSuccess: false });
    expect(loadOntology).not.toHaveBeenCalled();

    expect(await fixture.controller.loadOntology(sampleLoad)).toEqual({
      loadGeneration: 2,
    });
    shouldReject = false;
    const next = await registerToolsForTest({
      controller: { loadOntology },
      host: { modelContext: fixture.documentObject.modelContext },
    });
    try {
      expect(next.webMcpRegistration.isAvailable).toBe(true);
      expect(fixture.activeTools.size).toBe(EXPECTED_TOOL_NAMES.length);
      expect(
        await fixture.activeTools.get("load_ontology").execute(sampleLoad),
      ).toMatchObject({ isSuccess: true });
      expect(
        await fixture.registeredToolDefinitions[0].execute(sampleLoad),
      ).toMatchObject({ isSuccess: false });
      expect(loadOntology).toHaveBeenCalledTimes(2);
    } finally {
      next.webMcpRegistration.dispose();
      fixture.webMcpRegistration.dispose();
    }
  });

  test("a rejected host registration leaves ordinary controller loads usable", async () => {
    const application = await canonicalControllerHarness();
    const fixture = await registerToolsForTest({
      controller: application.controller,
      host: {
        beforeAccept({ name }) {
          if (name === "get_ontology_summary") {
            throw new Error("Partial fixture refusal");
          }
        },
      },
    });
    try {
      expect(fixture.activeTools.size).toBe(0);
      expect(application.controller.getState()).toMatchObject({
        status: "ready",
        loadGeneration: 1,
      });
      await expect(
        application.load("urn:ordinary-after-registration-refusal"),
      ).resolves.toMatchObject({
        status: "ready",
        loadGeneration: 2,
      });
    } finally {
      fixture.webMcpRegistration.dispose();
      application.controller.dispose();
    }
  });

  test.each([false, true])(
    "fences a prefix before readiness and retires during a pending registration (rejects=%s)",
    async (rejects) => {
      const entered = Promise.withResolvers();
      const pending = Promise.withResolvers();
      const loadOntology = jest.fn(async () => ({ loadGeneration: 2 }));
      const fixture = startToolsForTest({
        controller: { loadOntology },
        host: {
          beforeAccept(definition) {
            if (definition.name === "get_ontology_summary") {
              entered.resolve();
              return pending.promise;
            }
          },
        },
      });
      try {
        await entered.promise;
        const stale = fixture.activeTools.get("load_ontology");
        expect(stale).toBeDefined();
        expect(fixture.webMcpRegistration.isAvailable).toBe(false);
        expect(await stale.execute(sampleLoad)).toMatchObject({
          isSuccess: false,
        });
        fixture.webMcpRegistration.dispose();
        fixture.webMcpRegistration.dispose();
        expect(fixture.activeTools.size).toBe(0);
        expect(await stale.execute(sampleLoad)).toMatchObject({
          isSuccess: false,
        });
        if (rejects) {
          pending.reject(new Error("Pending host was retired"));
        } else {
          pending.resolve();
        }
        await fixture.webMcpRegistration.whenRegistered;
        expect(fixture.webMcpRegistration.isAvailable).toBe(false);
        expect(fixture.webMcpRegistration.availabilityReason).toBe(
          "unsupported",
        );
        expect(fixture.consoleWarnings).toEqual([]);
        expect(fixture.registerTool).toHaveBeenCalledTimes(3);
        expect(loadOntology).not.toHaveBeenCalled();
      } finally {
        pending.resolve();
        fixture.webMcpRegistration.dispose();
        await fixture.webMcpRegistration.whenRegistered;
      }
    },
  );

  test("accepted calls keep independent cancellation across adapter retirement", async () => {
    const entered = Promise.withResolvers();
    const release = Promise.withResolvers();
    const signals = [];
    const registration = await registerToolsForTest({
      controller: {
        async setVisualizationView(_request, { signal }) {
          signals.push(signal);
          if (signals.length === 2) {
            entered.resolve();
          }
          if (signals.length <= 2) {
            await release.promise;
          }
          signal.throwIfAborted();
          return { loadGeneration: 1 };
        },
      },
    });
    const execute = registration.activeTools.get(
      "set_visualization_view",
    ).execute;
    const first = new AbortController();
    const second = new AbortController();
    const calls = [
      execute({ layout: "pause" }, { signal: first.signal }),
      execute({ layout: "resume" }, { signal: second.signal }),
    ];
    try {
      await entered.promise;
      first.abort();
      registration.webMcpRegistration.dispose();
      expect(signals).toEqual([first.signal, second.signal]);
      expect(second.signal.aborted).toBe(false);
      expect(
        await execute({ layout: "resume" }, { signal: second.signal }),
      ).toMatchObject({ isSuccess: false });
      release.resolve();
      await expect(calls[0]).resolves.toMatchObject({ isSuccess: false });
      await expect(calls[1]).resolves.toMatchObject({ isSuccess: true });
    } finally {
      release.resolve();
      registration.webMcpRegistration.dispose();
      await Promise.allSettled(calls);
    }
  });

  test("aborts a pending registration when the page disposes first", async () => {
    const pendingRegistrationResolvers = [];
    const registrationHost = createRegistrationHost({
      registerTool: () =>
        new Promise((resolve) => {
          pendingRegistrationResolvers.push(resolve);
        }),
    });
    const webMcpRegistration = registerWebMcpTools({
      controller: createControllerDouble(),
      documentObject: registrationHost.documentObject,
      windowObject: registrationHost.windowObject,
    });

    webMcpRegistration.dispose();
    // Settle whatever the host still holds, including registrations the
    // adapter starts after the first resolves.
    for (let settleRound = 0; settleRound < 10; settleRound += 1) {
      pendingRegistrationResolvers.splice(0).forEach((resolve) => resolve());
      await Promise.resolve();
    }
    await webMcpRegistration.whenRegistered;

    expect(webMcpRegistration.isAvailable).toBe(false);
  });

  test("never cancels a controller operation of its own accord", async () => {
    const observedSignals = [];
    const registration = await registerToolsForTest({
      controller: {
        loadOntology: async (request, { signal } = {}) => {
          observedSignals.push(signal?.aborted ?? null);
          return { loadGeneration: 2 };
        },
      },
    });
    const toolDefinition = registration.registeredToolDefinitions.find(
      (candidateDefinition) => candidateDefinition.name === "load_ontology",
    );

    await toolDefinition.execute({
      source: { kind: "vowl-json-url", url: "https://example.test/m.json" },
    });

    // A call the page did not cancel arrives at the controller uncancelled;
    // the lifecycle signal governs registrations, not operations.
    expect(observedSignals).toEqual([null]);
  });
});
