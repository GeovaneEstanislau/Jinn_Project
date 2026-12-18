import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";

function makeProvider(id: string, completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("ReadCache by SHA-256 hash and deterministic circuit breaker", () => {
  it("returns cached read_file content when hash is unchanged without triggering duplicateOp", async () => {
    let fileContent = "v1-content";
    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: fileContent }));
    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy
    } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m", toolCalls: [{ id: "r1", name: "read_file", arguments: { path: "a.ts" } }] };
      if (turn === 2) return { content: "", model: "m", toolCalls: [{ id: "r2", name: "read_file", arguments: { path: "a.ts" } }] };
      if (turn === 3) {
        fileContent = "v2-updated-content";
        return { content: "", model: "m", toolCalls: [{ id: "r3", name: "read_file", arguments: { path: "a.ts" } }] };
      }
      return { content: "Done.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    const res = await orchestrator.startTask("t-cache", "Read a.ts", "gemini", "m");
    expect(res.content).toBe("Done.");
    expect(readFileSpy).toHaveBeenCalledTimes(3);

    const toolMessages = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(toolMessages[0].content).toBe("v1-content");
    const cachedPayload = JSON.parse(toolMessages[1].content);
    expect(cachedPayload.fromCache).toBe(true);
    expect(cachedPayload.content).toBe("v1-content");
    expect(toolMessages[2].content).toBe("v2-updated-content");
  });

  it("aborts early with circuit breaker when emptySearchCount >= 4 without applied writes", async () => {
    const searchTextSpy = vi.fn(async () => ({ ok: true as const, value: [] }));
    const workspace = {
      searchText: searchTextSpy
    } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      return { content: "", model: "m", toolCalls: [{ id: `s${turn}`, name: "search_text", arguments: { query: `q${turn}` } }] };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    await orchestrator.startTask("t-cb", "Find missing symbol", "gemini", "m");
    expect(orchestrator.getState()).toBe("FAILED");
    expect(turn).toBe(4);
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("Circuit breaker triggered: emptySearchCount=4"))).toBe(true);
  });
});
