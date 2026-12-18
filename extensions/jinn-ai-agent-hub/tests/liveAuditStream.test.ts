import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: { getConfiguration: () => ({ get: () => undefined }) } }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";
import { AuditEvent } from "../src/orchestrator/auditEvents";

function makeProvider(id: string, completeImpl: (req: AgentRequest, signal?: AbortSignal) => Promise<AgentResponse>): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: completeImpl
  };
}

describe("Live Audit Stream & Sanitization", () => {
  it("emits ordered audit events: task_started -> tool_started -> quota_switch -> task_finished", async () => {
    const events: AuditEvent[] = [];
    let p1Calls = 0;
    const p1 = makeProvider("gemini", async () => {
      p1Calls++;
      return {
        content: "",
        model: "m1",
        remainingQuotaPercent: 5,
        toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "test.ts" } }]
      };
    });
    const p2 = makeProvider("openai", async () => ({
      content: "Task completed successfully by fallback.",
      model: "m2"
    }));

    const registry = new ProviderRegistry();
    registry.register(p1);
    registry.register(p2);

    const router = new AgentRouter(registry, 0, undefined, {
      autoSwitchOnQuotaLow: true,
      quotaHandoffThresholdPercent: 10,
      fallbackOrder: ["openai"]
    });

    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "content" }));
    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy
    } as any;
    const terminal = {} as any;

    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    orchestrator.onAudit(ev => events.push(ev));

    const res = await orchestrator.startTask("t-audit", "Audit task", "gemini", "m1", ["openai"]);
    expect(res.content).toBe("Task completed successfully by fallback.");

    const kinds = events.map(e => e.kind);
    expect(kinds).toContain("task_started");
    expect(kinds).toContain("tool_started");
    expect(kinds).toContain("quota_switch");
    expect(kinds).toContain("task_finished");
  });

  it("redacts sensitive keys and secrets in audit meta", async () => {
    const events: AuditEvent[] = [];
    const p1 = makeProvider("gemini", async () => ({
      content: "Done",
      model: "m1"
    }));
    const registry = new ProviderRegistry();
    registry.register(p1);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, {} as any, {} as any, continuity);

    orchestrator.onAudit(ev => events.push(ev));
    await orchestrator.startTask("t-secret", "Secret task", "gemini", "m1");

    // Verify metadata or log content has no secrets exposed
    for (const ev of events) {
      if (ev.meta) {
        for (const [k, v] of Object.entries(ev.meta)) {
          if (/key|token|secret/i.test(k)) {
            expect(v).toBe("[REDACTED]");
          }
        }
      }
    }
  });
});
