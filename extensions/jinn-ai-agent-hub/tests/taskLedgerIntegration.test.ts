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

describe("TaskLedger integration in AgentOrchestrator", () => {
  it("injects [QUADRO DA TAREFA] after the verbatim user prompt on every turn", async () => {
    const seenLedgers: string[] = [];
    let turn = 0;
    const provider = makeProvider("gemini", async req => {
      turn += 1;
      const ledgerMsg = req.messages.find(m => m.role === "system" && m.content.includes("[QUADRO DA TAREFA]"));
      expect(ledgerMsg).toBeDefined();
      seenLedgers.push(ledgerMsg!.content);
      if (turn === 1) {
        return { content: "", model: "m", toolCalls: [{ id: "r1", name: "read_file", arguments: { path: "README.md" } }] };
      }
      return { content: "Done.", model: "m" };
    });

    const workspace = {
      getRoot: () => "D:/repo",
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: async () => ({ ok: true as const, value: "# README" })
    } as any;

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    const res = await orchestrator.startTask("t-ledger", "Read README.md", "gemini", "m");
    expect(res.content).toBe("Done.");
    expect(seenLedgers).toHaveLength(2);
    expect(seenLedgers[0]).toContain("Objetivo: Read README.md");
  });
});
