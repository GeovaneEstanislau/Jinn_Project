import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";
import { findChangedLineRange } from "../src/workspace/editorTracker";

function makeProvider(id: string, completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("Quota handoff, one-time approval, AbortController, and editorTracker", () => {
  it("hands off to the next configured provider when remaining quota <= 10% and preserves completed operations", async () => {
    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "hello" }));
    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy
    } as any;
    const terminal = {} as any;

    let firstProviderCalls = 0;
    let secondProviderCalls = 0;

    const p1 = makeProvider("gemini", async () => {
      firstProviderCalls += 1;
      return {
        content: "",
        model: "m1",
        remainingQuotaPercent: 8,
        toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.ts" } }]
      };
    });

    const p2 = makeProvider("openai", async req => {
      secondProviderCalls += 1;
      const hasHandoffAlert = req.messages.some(m => m.role === "system" && m.content.includes("[AGENT HANDOFF]"));
      expect(hasHandoffAlert).toBe(true);
      return { content: "Completed by second provider.", model: "m2" };
    });

    const registry = new ProviderRegistry();
    registry.register(p1);
    registry.register(p2);

    const router = new AgentRouter(registry, 0, undefined, { autoSwitchOnQuotaLow: true, quotaHandoffThresholdPercent: 10 });
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    const res = await orchestrator.startTask("t-handoff", "Read a.ts and finish", "gemini", "m1", ["openai"]);
    expect(res.content).toBe("Completed by second provider.");
    expect(firstProviderCalls).toBe(1);
    expect(secondProviderCalls).toBe(1);
    expect(readFileSpy).toHaveBeenCalledTimes(1);
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("Quota handoff: gemini -> openai"))).toBe(true);
  });

  it("does not trigger quota handoff when autoSwitchOnQuotaLow is false", async () => {
    const p1 = makeProvider("gemini", async () => ({
      content: "Stayed on primary.",
      model: "m1",
      remainingQuotaPercent: 5
    }));
    const p2 = makeProvider("openai", async () => ({ content: "Should not run", model: "m2" }));

    const registry = new ProviderRegistry();
    registry.register(p1);
    registry.register(p2);

    const router = new AgentRouter(registry, 0, undefined, { autoSwitchOnQuotaLow: false, quotaHandoffThresholdPercent: 10 });
    const res = await router.complete("gemini", { model: "m1", messages: [{ role: "user", content: "hi" }] }, undefined, ["openai"]);
    expect(res.content).toBe("Stayed on primary.");
    expect(res.quotaHandoff).toBeUndefined();
  });

  it("applies one-time task approval to subsequent REQUIRE_APPROVAL operations", async () => {
    const applyWriteSpy = vi.fn(async () => ({ ok: true as const, value: true }));
    const workspace = {
      fileExists: async () => ({ ok: true as const, value: false }),
      prepareWrite: async (filePath: string, content: string) => ({
        ok: true as const,
        value: { path: filePath, before: "", after: content, diff: "+new", risk: { level: "REQUIRE_APPROVAL" as const, reason: "write" } }
      }),
      applyWrite: applyWriteSpy
    } as any;
    const terminal = {} as any;

    let turn = 0;
    const p1 = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m1", toolCalls: [{ id: "w1", name: "write_file", arguments: { path: "f1.ts", content: "1" } }] };
      if (turn === 2) return { content: "", model: "m1", toolCalls: [{ id: "w2", name: "write_file", arguments: { path: "f2.ts", content: "2" } }] };
      return { content: "All writes done.", model: "m1" };
    });

    const registry = new ProviderRegistry();
    registry.register(p1);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    await orchestrator.startTask("t-approve-once", "Write two files", "gemini", "m1");
    expect(orchestrator.getState()).toBe("WAITING_FOR_APPROVAL");

    await orchestrator.resolveApproval(true);
    expect(orchestrator.getState()).toBe("COMPLETED");
    expect(applyWriteSpy).toHaveBeenCalledTimes(2);
  });

  it("aborts in-flight router request when cancelTask() is called", async () => {
    let observedAbort = false;
    const p1 = makeProvider("gemini", async (_req, signal) => {
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          observedAbort = true;
          reject(new Error("aborted"));
        });
      });
    });

    const registry = new ProviderRegistry();
    registry.register(p1);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, {} as any, {} as any, continuity);

    const runPromise = orchestrator.startTask("t-cancel", "Long task", "gemini", "m1");
    await new Promise(r => setTimeout(r, 15));
    orchestrator.cancelTask();
    await runPromise;

    expect(observedAbort).toBe(true);
    expect(orchestrator.getState()).toBe("CANCELLED");
  });

  it("computes changed line range for live editor highlight", () => {
    const range = findChangedLineRange("a\nb\nc\nd", "a\nb-edited\nc-edited\nd");
    expect(range).toEqual({ startLine: 1, endLine: 2 });
  });
});
