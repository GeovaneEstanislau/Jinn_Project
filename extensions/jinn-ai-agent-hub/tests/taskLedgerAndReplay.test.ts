import * as fs from "fs/promises";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { TaskLedger, estimateMessageTokens, pruneHistorySafe } from "../src/orchestrator/taskLedger";
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, AgentMessage, AgentResponse, ProviderRequestError } from "../src/providers/providerTypes";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { Logger } from "../src/core/logger";
import { ContinuityManager } from "../src/router/continuityManager";

function makeProvider(id: string, turns: any[]): AIProvider {
  let idx = 0;
  return {
    id,
    displayName: id,
    listModels: async () => [],
    checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
    complete: async (): Promise<AgentResponse> => {
      const step = turns[Math.min(idx, turns.length - 1)];
      idx += 1;
      if (step.error503) {
        throw new ProviderRequestError("Gemini returned HTTP 503.", 503, undefined, "transient");
      }
      return { content: step.content ?? "", model: "m", toolCalls: step.toolCalls };
    }
  };
}

describe("TaskLedger, safe history pruning, and replay regression harness", () => {
  it("renders TaskLedger within maxChars and tracks omitted counts", () => {
    const ledger = new TaskLedger("Atualizar JINN_EVOLUTION.md");
    ledger.targetStatus = "resolvido";
    ledger.targetPaths = ["JINN_EVOLUTION.md"];
    for (let i = 1; i <= 6; i += 1) {
      ledger.recordRead(`file${i}.ts`, `L1-50`, `hash${i}0000`, i);
    }
    ledger.recordSearch("licenciamento", 0, 2);
    const rendered = ledger.render(7, "agir", 1500);
    expect(rendered).toContain("[QUADRO DA TAREFA]");
    expect(rendered).toContain("+2 anteriores");
    expect(rendered.length).toBeLessThanOrEqual(1500);
  });

  it("prunes old tool/assistant messages while preserving system, user, last 2 turns, and editingPath", () => {
    const messages: AgentMessage[] = [
      { role: "system", content: "SYS" },
      { role: "user", content: "USER GOAL" },
      { role: "tool", toolCallId: "t1", content: "x".repeat(600) },
      { role: "tool", toolCallId: "t2", content: `JINN_EVOLUTION.md ${"y".repeat(600)}` },
      { role: "assistant", content: "a".repeat(300) },
      { role: "user", content: "recent-1" },
      { role: "assistant", content: "recent-2" },
      { role: "user", content: "recent-3" },
      { role: "assistant", content: "recent-4" }
    ];
    const beforeTokens = estimateMessageTokens(messages);
    const { messages: pruned, prunedCount } = pruneHistorySafe(messages, Math.floor(beforeTokens * 0.8), "JINN_EVOLUTION.md");
    expect(prunedCount).toBeGreaterThanOrEqual(1);
    expect(pruned[0].content).toBe("SYS");
    expect(pruned[1].content).toBe("USER GOAL");
    expect(pruned[2].content).toContain("[resultado omitido na poda de contexto");
    expect(pruned[3].content).toContain("JINN_EVOLUTION.md");
    expect(pruned[8].content).toBe("recent-4");
  });

  it("replays all 4 sanitized trace fixtures without regression", async () => {
    const fixturesDir = path.join(__dirname, "fixtures", "traces");
    const files = (await fs.readdir(fixturesDir)).filter(f => f.endsWith(".json")).sort();
    expect(files.length).toBe(4);

    for (const file of files) {
      const raw = JSON.parse(await fs.readFile(path.join(fixturesDir, file), "utf8"));
      const workspace = {
        getRoot: () => "D:/repo",
        assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
        readFile: async () => ({ ok: true as const, value: "# README\nContent" }),
        searchText: async () => ({ ok: true as const, value: [] }),
        listTreeCompact: async () => ({ ok: true as const, value: "README.md\nsrc/" })
      } as any;

      const registry = new ProviderRegistry();
      registry.register(makeProvider("gemini", raw.turns));
      const router = new AgentRouter(registry, 2, async () => {});
      const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
      const continuity = new ContinuityManager(logger);
      const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

      const res = await orchestrator.startTask(`replay-${raw.name}`, raw.goal, "gemini", "m");
      const task = orchestrator.getCurrentTask()!;
      expect(task.messages.some(m => m.role === "tool" && m.content.includes("Skipped duplicate operation"))).toBe(false);
      if (raw.name === "04-consecutive-503") {
        expect(res.content).toBe("Recovered after 503.");
      }
      if (raw.name === "03-explore-until-max-turns") {
        expect(orchestrator.getState()).toBe("FAILED");
      }
    }
  });
});
