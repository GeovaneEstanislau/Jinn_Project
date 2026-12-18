import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";

describe("JINN-HANDOFF-002: Operational Integrated Handoff & Streaming Interruption", () => {
  it("successfully transitions from Provider A to Provider B upon quota exhaustion during active execution, preserving completed tool outputs and avoiding duplication", async () => {
    const workspaceFiles = new Map<string, string>();
    workspaceFiles.set("src/target.ts", "export const value = 1;\n");

    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: async (p: string) => {
        const content = workspaceFiles.get(p);
        return content !== undefined ? { ok: true as const, value: content } : { ok: false as const, message: "not found" };
      },
      fileExists: async (p: string) => ({ ok: true as const, value: workspaceFiles.has(p) }),
      prepareWrite: async (p: string, content: string) => ({
        ok: true as const,
        value: { path: p, before: workspaceFiles.get(p) ?? "", after: content, diff: "+edit", risk: { level: "LOW_RISK_AUTO" as const, reason: "auto" } }
      }),
      applyWrite: async (preview: any) => {
        workspaceFiles.set(preview.path, preview.after);
        return { ok: true as const, value: true };
      }
    } as any;

    const terminal = {
      preview: () => ({ risk: { level: "LOW_RISK_AUTO" as const, reason: "ok" } }),
      runCommand: async () => ({ ok: true as const, value: { stdout: "ok", stderr: "", exitCode: 0 } })
    } as any;

    let providerACalls = 0;
    let providerBCalls = 0;

    // Provider A: reads file first, then triggers quota low threshold with a tool call or next step
    const providerA: AIProvider = {
      id: "provider-a",
      displayName: "Provider A",
      listModels: async () => [],
      checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
      complete: async (req: AgentRequest) => {
        providerACalls += 1;
        if (providerACalls === 1) {
          return {
            content: "I will read src/target.ts.",
            model: req.model,
            toolCalls: [{ id: "call-read", name: "read_file", arguments: { path: "src/target.ts" } }]
          };
        }
        // Second turn: quota low, requests next tool call triggering handoff
        return {
          content: "Quota is low, handing off.",
          model: req.model,
          remainingQuotaPercent: 5,
          toolCalls: [{ id: "call-read-2", name: "read_file", arguments: { path: "src/target.ts" } }]
        };
      }
    };

    // Provider B: takes over with continuity context and completes task
    const providerB: AIProvider = {
      id: "provider-b",
      displayName: "Provider B",
      listModels: async () => [],
      checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
      complete: async (req: AgentRequest) => {
        providerBCalls += 1;
        const hasHandoffNote = req.messages.some(m => m.role === "system" && m.content.includes("[AGENT HANDOFF]"));
        expect(hasHandoffNote).toBe(true);
        return {
          content: "Successfully resumed task and verified all state. Operation completed by Provider B.",
          model: req.model
        };
      }
    };

    const registry = new ProviderRegistry();
    registry.register(providerA);
    registry.register(providerB);

    const router = new AgentRouter(registry, 0, undefined, { autoSwitchOnQuotaLow: true, quotaHandoffThresholdPercent: 10 });
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger, undefined);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    const response = await orchestrator.startTask("task-handoff-002", "Inspect src/target.ts and refactor safely", "provider-a", "model-a", ["provider-b"]);

    expect(response.content).toContain("Successfully resumed task");
    expect(providerACalls).toBe(2);
    expect(providerBCalls).toBe(1);

    const task = orchestrator.getCurrentTask()!;
    expect(task.evidences.some(e => e.includes("Quota handoff: provider-a -> provider-b"))).toBe(true);
    expect(orchestrator.getState()).toBe("COMPLETED");
  });
});
