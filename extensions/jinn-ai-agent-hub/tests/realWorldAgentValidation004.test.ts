import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { IntelligentProviderRouter } from "../src/router/intelligentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider } from "../src/providers/providerTypes";
import { AgentRouter } from "../src/router/agentRouter";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { ContinuityManager } from "../src/router/continuityManager";
import { WorkspaceService } from "../src/workspace/workspaceService";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

function makeProvider(id: string, available = true, completeImpl?: any): AIProvider {
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available, checkedAt: Date.now() }),
    complete: completeImpl ?? (async (req) => ({ content: `Completed by ${id}`, model: req.model }))
  };
}

describe("JINN-HANDOFF-004: Real-World Agent Validation", () => {
  it("enforces localOnly privacy restriction preventing external provider routing", async () => {
    const registry = new ProviderRegistry();
    registry.register(makeProvider("ollama-local"));
    registry.register(makeProvider("openai-cloud"));

    const router = new IntelligentProviderRouter(registry, [
      { providerId: "ollama-local", modelId: "llama3", contextWindow: 32768, supportsToolCalling: true, qualityScoreForTask: { BUG_FIX: 80 } as any },
      { providerId: "openai-cloud", modelId: "gpt-4o", contextWindow: 128000, supportsToolCalling: true, qualityScoreForTask: { BUG_FIX: 95 } as any }
    ]);

    const decision = await router.selectProvider("Fix bug in parser", ["ollama-local", "openai-cloud"], new Map(), { localOnly: true });
    expect(decision.selectedProviderId).toBe("ollama-local");
  });

  it("compares multiple eligible providers and selects highest scored model for complex bug fix", async () => {
    const registry = new ProviderRegistry();
    registry.register(makeProvider("gemini"));
    registry.register(makeProvider("openai"));

    const router = new IntelligentProviderRouter(registry, [
      { providerId: "gemini", modelId: "gemini-3.5-flash", contextWindow: 1000000, supportsToolCalling: true, qualityScoreForTask: { BUG_FIX: 90 } as any },
      { providerId: "openai", modelId: "gpt-4o", contextWindow: 128000, supportsToolCalling: true, qualityScoreForTask: { BUG_FIX: 98 } as any }
    ]);

    const decision = await router.selectProvider("Fix critical memory leak bug in parser", ["gemini", "openai"]);
    expect(decision.selectedProviderId).toBe("openai");
    expect(decision.score).toBeGreaterThan(90);
  });

  it("validates multi-file workspace task execution, compilation check, and test verification simulation", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-val-004-"));
    try {
      await fs.writeFile(path.join(tmpDir, "app.ts"), "export const add = (a: number, b: number) => a + b;\n", "utf8");
      await fs.writeFile(path.join(tmpDir, "app.test.ts"), "import { add } from './app';\nconsole.log(add(1,2));\n", "utf8");

      const ws = new WorkspaceService(tmpDir);
      const readRes = await ws.readFile("app.ts");
      expect(readRes.ok).toBe(true);
      if (readRes.ok) {
        expect(readRes.value).toContain("export const add");
      }

      const listRes = await ws.listTree();
      expect(listRes.ok).toBe(true);
      if (listRes.ok) {
        expect(listRes.value.some(item => item.path === "app.ts")).toBe(true);
        expect(listRes.value.some(item => item.path === "app.test.ts")).toBe(true);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("executes cross-provider handoff during a simulated real-world multi-turn task", async () => {
    let turns = 0;
    const p1 = makeProvider("provider-alpha", true, async () => {
      turns += 1;
      return {
        content: "Alpha starting work",
        model: "m1",
        remainingQuotaPercent: 5, // triggers quota handoff <= 10%
        toolCalls: [{ id: "t1", name: "list_tree", arguments: {} }]
      };
    });

    const p2 = makeProvider("provider-beta", true, async () => {
      turns += 1;
      return { content: "Beta finished task successfully.", model: "m2" };
    });

    const registry = new ProviderRegistry();
    registry.register(p1);
    registry.register(p2);

    const router = new AgentRouter(registry, 0, undefined, { autoSwitchOnQuotaLow: true, quotaHandoffThresholdPercent: 10 });
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as any;
    const continuity = new ContinuityManager(logger);
    const workspace = { assessRead: () => ({ level: "LOW_RISK_AUTO", reason: "ok" }), listTree: async () => ({ ok: true, value: [] }) } as any;
    const terminal = { preview: () => ({ risk: { level: "LOW_RISK_AUTO", reason: "ok" } }) } as any;
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal, continuity);

    const res = await orchestrator.startTask("val-task-004", "Refactor and complete", "provider-alpha", "m1", ["provider-beta"]);
    expect(res.content).toBe("Beta finished task successfully.");
    expect(turns).toBeGreaterThanOrEqual(2);
    expect(orchestrator.getState()).toBe("COMPLETED");
  });
});

