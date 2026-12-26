import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  window: {
    createOutputChannel: () => ({ appendLine: () => {}, show: () => {}, dispose: () => {} })
  },
  workspace: {
    getConfiguration: () => ({ get: () => undefined })
  }
}));
import { Logger } from "../src/core/logger";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel, ProviderRequestError } from "../src/providers/providerTypes";
import { AgentRouter } from "../src/router/agentRouter";

function makeProvider(
  id: string,
  completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>,
  health: ProviderHealth = { available: true }
): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async (): Promise<ProviderModel[]> => [{ id: `${id}-model`, displayName: `${id}-model` }],
    checkHealth: async () => health,
    complete: completeImpl
  };
}

describe("Stabilization regressions", () => {
  it("transitions orchestrator to FAILED and records lastError on non-abort provider failure", async () => {
    const registry = new ProviderRegistry();
    registry.register(
      makeProvider("failing", async () => {
        throw new ProviderRequestError("Upstream failure", 500, undefined, "transient");
      })
    );
    const router = new AgentRouter(registry, 0, async () => {});
    const orchestrator = new AgentOrchestrator(router, new Logger());

    await expect(orchestrator.startTask("t-fail", "Fix bug", "failing", "failing-model", [])).rejects.toThrow(/Upstream failure/);
    expect(orchestrator.getState()).toBe("FAILED");
    const task = orchestrator.getCurrentTask();
    expect(task?.state).toBe("FAILED");
    expect(task?.lastError).toMatch(/Upstream failure/);
  });

  it("falls back to next provider on invalid API key (401) and reports reason", async () => {
    const registry = new ProviderRegistry();
    registry.register(
      makeProvider("primary", async () => {
        throw new ProviderRequestError("Invalid API key", 401, undefined, "auth");
      })
    );
    registry.register(
      makeProvider("backup", async () => ({ content: "Recovered on backup", model: "backup-model" }))
    );
    const router = new AgentRouter(registry, 0, async () => {}, { autoSwitchOnQuotaLow: true });

    const res = await router.complete("primary", { model: "primary-model", messages: [{ role: "user", content: "hi" }] }, undefined, ["backup"]);
    expect(res.content).toBe("Recovered on backup");
    expect(res.quotaHandoff?.fromProviderId).toBe("primary");
    expect(res.quotaHandoff?.toProviderId).toBe("backup");
    expect(res.quotaHandoff?.reason).toMatch(/invalid_api_key/);
  });

  it("never falls back to another provider when cancelled via AbortSignal", async () => {
    const registry = new ProviderRegistry();
    let backupCalled = false;
    const ac = new AbortController();
    registry.register(
      makeProvider("primary", async () => {
        ac.abort(new Error("Cancelled by user"));
        throw new Error("Cancelled by user");
      })
    );
    registry.register(
      makeProvider("backup", async () => {
        backupCalled = true;
        return { content: "should not run", model: "backup-model" };
      })
    );
    const router = new AgentRouter(registry, 0, async () => {}, { autoSwitchOnQuotaLow: true });

    await expect(
      router.complete("primary", { model: "primary-model", messages: [{ role: "user", content: "hi" }] }, ac.signal, ["backup"])
    ).rejects.toThrow(/Cancelled/);
    expect(backupCalled).toBe(false);
  });

  it("blocks cloud providers when localOnly is enabled", async () => {
    const registry = new ProviderRegistry();
    let cloudCalled = false;
    registry.register(
      makeProvider("openai", async () => {
        cloudCalled = true;
        return { content: "nope", model: "gpt" };
      })
    );
    const router = new AgentRouter(registry, 0, async () => {}, { localOnly: true });

    await expect(
      router.complete("openai", { model: "gpt", messages: [{ role: "user", content: "hi" }] }, undefined, [])
    ).rejects.toThrow(/Local-only mode/);
    expect(cloudCalled).toBe(false);
  });

  it("streams chunks progressively from provider.stream to orchestrator streamingText", async () => {
    const registry = new ProviderRegistry();
    const seenStreaming: string[] = [];
    const streamingProvider = makeProvider("streamer", async () => ({ content: "unused", model: "s-model" }));
    streamingProvider.stream = async (_req, onChunk) => {
      onChunk("Olá ");
      onChunk("mundo");
      return { content: "Olá mundo", model: "s-model" };
    };
    registry.register(streamingProvider);
    const router = new AgentRouter(registry, 0, async () => {});
    const orchestrator = new AgentOrchestrator(router, new Logger());
    orchestrator.onDidChange(() => {
      const t = orchestrator.getCurrentTask();
      if (t?.streamingText) seenStreaming.push(t.streamingText);
    });

    await orchestrator.startTask("t-stream", "Diga olá", "streamer", "s-model", []);
    expect(seenStreaming).toContain("Olá ");
    expect(seenStreaming).toContain("Olá mundo");
    expect(orchestrator.getState()).toBe("COMPLETED");
  });

  it("aborts with a retryable timeout error when request exceeds timeout", async () => {
    const registry = new ProviderRegistry();
    registry.register(
      makeProvider("slow", async (_req, signal) => {
        return await new Promise<AgentResponse>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")));
        });
      })
    );
    const router = new AgentRouter(registry, 0, async () => {});
    const origGet = (await import("vscode")).workspace.getConfiguration;
    (await import("vscode")).workspace.getConfiguration = () => ({ get: (k: string) => (k === "requestTimeoutMs" ? 5000 : undefined) }) as any;
    vi.useFakeTimers();
    try {
      const p = router.complete("slow", { model: "slow-model", messages: [{ role: "user", content: "hi" }] });
      const assertion = expect(p).rejects.toThrow(/Tempo limite excedido|timed out/i);
      await vi.advanceTimersByTimeAsync(5100);
      await assertion;
    } finally {
      vi.useRealTimers();
      (await import("vscode")).workspace.getConfiguration = origGet;
    }
  });
});
