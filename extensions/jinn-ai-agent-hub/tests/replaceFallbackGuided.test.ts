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

describe("Guided fallback for repeated replace_in_file failures", () => {
  it("invalidates ReadCache on 1st failure and recommends section replacement on 2nd failure", async () => {
    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "line1\nline2\n" }));
    let failReplace = true;
    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy,
      prepareReplaceInFile: async () =>
        failReplace
          ? { ok: false as const, message: "SEARCH block not found." }
          : { ok: true as const, value: { path: "doc.md", before: "line1", after: "line1-new", diff: "+new", risk: { level: "LOW_RISK_AUTO" as const, reason: "ok" } } },
      applyWrite: async () => ({ ok: true as const, value: true })
    } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m", toolCalls: [{ id: "r1", name: "read_file", arguments: { path: "doc.md" } }] };
      if (turn === 2) return { content: "", model: "m", toolCalls: [{ id: "p1", name: "replace_in_file", arguments: { path: "doc.md", search: "x", replace: "y" } }] };
      return { content: "Done.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    await orchestrator.startTask("t-rep-1", "Edit doc.md", "gemini", "m");
    expect(orchestrator.getState()).toBe("BLOCKED");
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("cache invalidated"))).toBe(true);

    // 2nd failure on the same file should recommend larger anchor or replace_lines
    await orchestrator.handleToolCall({ id: "p2", name: "replace_in_file", arguments: { path: "doc.md", search: "x", replace: "y" } });
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("ESCALATION 2/3") || e.includes("replace_lines"))).toBe(true);

    // Successful write clears the failure counter
    failReplace = false;
    await orchestrator.handleToolCall({ id: "p3", name: "replace_in_file", arguments: { path: "doc.md", search: "line1", replace: "line1-new" } });
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("Applied diff for doc.md"))).toBe(true);
  });
});
