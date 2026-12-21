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

describe("readFailureByPath deterministic fallback table (ENOENT, EISDIR, EACCES, AMBIGUOUS)", () => {
  it("records 1st failure, injects alternative route on 2nd failure, and clears readFailureByPath on success", async () => {
    let mode: "ENOENT" | "EISDIR" | "EACCES" | "OK" = "ENOENT";
    const workspace = {
      getRoot: () => "D:/repo",
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: async (p: string) => {
        if (mode === "OK") return { ok: true as const, value: "ok-content" };
        if (mode === "EISDIR") return { ok: false as const, message: `Target path is a directory: ${p}`, error: { code: "EISDIR" } };
        if (mode === "EACCES") return { ok: false as const, message: `Access denied: ${p}`, error: { code: "EACCES" } };
        return { ok: false as const, message: `ENOENT: ${p}`, error: { code: "ENOENT" } };
      },
      diagnoseReadError: (p: string, err: any) => ({
        code: err?.code ?? "ENOENT",
        normalizedPath: p,
        scopeRoot: "D:/repo",
        message: `${err?.code ?? "ENOENT"}: ${p}`
      })
    } as any;

    const registry = new ProviderRegistry();
    registry.register(makeProvider("gemini", async () => ({ content: "Done.", model: "m" })));
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    await orchestrator.startTask("t-rf", "Read file", "gemini", "m");

    // 1st ENOENT
    await orchestrator.handleToolCall({ id: "r1", name: "read_file", arguments: { path: "missing.md" } });
    // 2nd ENOENT -> mandatory alternative route
    await orchestrator.handleToolCall({ id: "r2", name: "read_file", arguments: { path: "missing.md" } });
    const msgs1 = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(JSON.parse(msgs1[0].content).attempt).toBe(1);
    expect(JSON.parse(msgs1[1].content).attempt).toBe(2);
    expect(JSON.parse(msgs1[1].content).message).toContain("Rota alternativa obrigatória");

    // EISDIR 1st & 2nd
    mode = "EISDIR";
    await orchestrator.handleToolCall({ id: "d1", name: "read_file", arguments: { path: "src" } });
    await orchestrator.handleToolCall({ id: "d2", name: "read_file", arguments: { path: "src" } });
    const msgs2 = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(JSON.parse(msgs2[3].content).message).toContain("list_tree");

    // EACCES 1st & 2nd
    mode = "EACCES";
    await orchestrator.handleToolCall({ id: "a1", name: "read_file", arguments: { path: "secret.txt" } });
    await orchestrator.handleToolCall({ id: "a2", name: "read_file", arguments: { path: "secret.txt" } });
    const msgs3 = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(JSON.parse(msgs3[5].content).message).toContain("search_text");

    // Success clears readFailureByPath
    mode = "OK";
    await orchestrator.handleToolCall({ id: "ok1", name: "read_file", arguments: { path: "missing.md" } });
    mode = "ENOENT";
    await orchestrator.handleToolCall({ id: "r3", name: "read_file", arguments: { path: "missing.md" } });
    const msgs4 = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(JSON.parse(msgs4[msgs4.length - 1].content).attempt).toBe(1);
  });
});
