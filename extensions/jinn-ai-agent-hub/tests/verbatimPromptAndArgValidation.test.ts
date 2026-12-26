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

describe("Verbatim prompt delivery and pre-execution tool argument validation", () => {
  it("delivers multiline prompt with code blocks and special chars verbatim to the orchestrator", async () => {
    const rawPrompt = "Analise o trecho:\n```ts\nconst x = a?.b ?? \"ok\";\n```\nE corrija!";
    let seenUserMessage = "";
    const provider = makeProvider("gemini", async req => {
      seenUserMessage = req.messages.find(m => m.role === "user")?.content ?? "";
      return { content: "Ok.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, {} as any, {} as any, continuity);

    await orchestrator.startTask("t-verb", rawPrompt, "gemini", "m");
    expect(seenUserMessage).toBe(`Goal: ${rawPrompt}`);
  });

  it("rejects empty required tool arguments without executing tool or incrementing totalDuplicateOps", async () => {
    const searchSpy = vi.fn(async () => ({ ok: true as const, value: [] }));
    const workspace = { searchText: searchSpy, getRoot: () => "D:/repo" } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m", toolCalls: [{ id: "s1", name: "search_text", arguments: { query: "   " } }] };
      if (turn === 2) return { content: "", model: "m", toolCalls: [{ id: "s2", name: "search_text", arguments: { query: "missingSymbol" } }] };
      return { content: "Concluded.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    const res = await orchestrator.startTask("t-val", "Search symbol", "gemini", "m");
    expect(res.content).toBe("Concluded.");
    expect(searchSpy).toHaveBeenCalledTimes(1);

    const toolMessages = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(toolMessages[0].content).toContain("Ferramenta 'search_text' não executada");
    expect(toolMessages[1].content).toContain('0 resultados para "missingSymbol"');
    expect(toolMessages[1].content).not.toBe("[]");
  });
});
