import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";

function makeProvider(id: string, completeImpl: (req: AgentRequest) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("Autonomous document creation via write_file without circuit breaker", () => {
  it("blocks repeated list_tree, resolves default .md path, and completes write_file", async () => {
    const listTreeSpy = vi.fn(async () => ({ ok: true as const, value: "README.md\nsrc/" }));
    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "# Project" }));
    const applyWriteSpy = vi.fn(async () => ({ ok: true as const, value: true }));

    const workspace = {
      getRoot: () => "D:/repo",
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      listTreeCompact: listTreeSpy,
      readFile: readFileSpy,
      fileExists: async () => ({ ok: true as const, value: false }),
      prepareWrite: async (filePath: string, content: string) => ({
        ok: true as const,
        value: { path: filePath, original: "", modified: content, diff: "+doc", risk: { level: "LOW_RISK_AUTO" as const, reason: "ok" } }
      }),
      applyWrite: applyWriteSpy
    } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m", toolCalls: [{ id: "l1", name: "list_tree", arguments: {} }] };
      if (turn === 2) return { content: "", model: "m", toolCalls: [{ id: "r1", name: "read_file", arguments: { path: "README.md" } }] };
      if (turn === 3) return { content: "", model: "m", toolCalls: [{ id: "l2", name: "list_tree", arguments: {} }] };
      if (turn === 4) return { content: "", model: "m", toolCalls: [{ id: "w1", name: "write_file", arguments: { content: "# Evolution\n" } }] };
      return { content: "Documento criado.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    const res = await orchestrator.startTask("t-doc", "Crie um documento markdown descrevendo toda a evolução", "gemini", "m");
    expect(res.content).toBe("Documento criado.");
    expect(orchestrator.getState()).toBe("COMPLETED");
    expect(listTreeSpy).toHaveBeenCalledTimes(1);
    expect(applyWriteSpy).toHaveBeenCalledTimes(1);
  });
});
