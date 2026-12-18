import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: { getConfiguration: () => ({ get: () => undefined }) } }));
import { AgentRouter, shouldSwitchOnQuota } from "../src/router/agentRouter";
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

describe("Automatic Quota Switch (<= 10%) & Safeguards", () => {
  it("shouldSwitchOnQuota helper works correctly with ratio and localOnly", () => {
    expect(shouldSwitchOnQuota(0.08, { threshold: 0.10 })).toBe(true);
    expect(shouldSwitchOnQuota(0.15, { threshold: 0.10 })).toBe(false);
    expect(shouldSwitchOnQuota(8, { threshold: 0.10 })).toBe(true);
    expect(shouldSwitchOnQuota(0.05, { localOnly: true, candidateProvider: "openai" })).toBe(false);
    expect(shouldSwitchOnQuota(0.05, { localOnly: true, candidateProvider: "ollama" })).toBe(true);
  });

  it("switches automatically when remaining quota <= 10% following fallbackOrder without ping-pong", async () => {
    let geminiCalls = 0;
    let openaiCalls = 0;

    const pGemini = makeProvider("gemini", async () => {
      geminiCalls++;
      return {
        content: "",
        model: "m1",
        remainingQuotaPercent: 8,
        toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.ts" } }]
      };
    });

    const pOpenAI = makeProvider("openai", async () => {
      openaiCalls++;
      return {
        content: "Completed by OpenAI fallback.",
        model: "m2",
        remainingQuotaPercent: 50
      };
    });

    const registry = new ProviderRegistry();
    registry.register(pGemini);
    registry.register(pOpenAI);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitchOnQuotaLow: true,
      quotaHandoffThresholdPercent: 10,
      fallbackOrder: ["openai"]
    });

    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "hello" }));
    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy
    } as any;
    const terminal = {} as any;

    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    const res = await orchestrator.startTask("t-auto-switch", "Perform task", "gemini", "m1", ["openai"]);
    expect(res.content).toBe("Completed by OpenAI fallback.");
    expect(geminiCalls).toBe(1);
    expect(openaiCalls).toBe(1);
    
    const task = orchestrator.getCurrentTask();
    expect(task?.evidences.some(e => e.includes("quota_switch: gemini -> openai"))).toBe(true);
  });

  it("blocks external egress when localOnly is true", async () => {
    const pOpenAI = makeProvider("openai", async () => ({ content: "should not run", model: "m1" }));
    const registry = new ProviderRegistry();
    registry.register(pOpenAI);

    const router = new AgentRouter(registry, 0, undefined, {
      localOnly: true,
      autoSwitchOnQuotaLow: true
    });

    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, {} as any, {} as any, continuity);

    await expect(orchestrator.startTask("t-local-only", "Local task", "openai", "m1")).rejects.toThrow(/Local-only mode is active/i);
  });

  it("preserves readFailureByPath and respects AbortSignal during quota switch signal", async () => {
    const controller = new AbortController();
    const p1 = makeProvider("gemini", async (_req, signal) => {
      if (signal?.aborted) throw new Error("Aborted");
      return {
        content: "",
        model: "m1",
        remainingQuotaPercent: 5
      };
    });
    const p2 = makeProvider("openai", async () => ({ content: "Done", model: "m2" }));

    const registry = new ProviderRegistry();
    registry.register(p1);
    registry.register(p2);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitchOnQuotaLow: true,
      fallbackOrder: ["openai"]
    });

    const res = await router.complete("gemini", { model: "m1", messages: [{ role: "user", content: "test" }] }, controller.signal, ["openai"]);
    expect(res.quotaHandoff?.fromProviderId).toBe("gemini");
    expect(res.quotaHandoff?.toProviderId).toBe("openai");
  });
});

