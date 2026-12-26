import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { WorkspaceService } from "../src/workspace/workspaceService";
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

describe("Operation idempotency, compact list_tree, empty-search hints, and progress breaker", () => {
  it("formats listTreeCompact with depth/maxEntries, ignores .vite/node_modules, and appends explicit truncation", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-tree-"));
    await fs.mkdir(path.join(tmpRoot, ".vite"), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, ".vite", "ignored.js"), "x", "utf8");
    await fs.mkdir(path.join(tmpRoot, "src"), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, "src", "a.ts"), "a", "utf8");
    await fs.writeFile(path.join(tmpRoot, "src", "b.ts"), "b", "utf8");
    await fs.writeFile(path.join(tmpRoot, "README.md"), "r", "utf8");

    const ws = new WorkspaceService(tmpRoot);
    const compact = await ws.listTreeCompact(undefined, 2, 2);
    expect(compact.ok).toBe(true);
    if (compact.ok) {
      expect(compact.value).not.toContain(".vite");
      expect(compact.value).toContain("truncado: exibindo 2 de");
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("returns cached operation output with turn prefix on repeated search_text and includes empty-search hint after 2 misses", async () => {
    const searchSpy = vi.fn(async () => ({ ok: true as const, value: [] }));
    const workspace = { searchText: searchSpy, getRoot: () => "D:/repo" } as any;

    let turn = 0;
    const provider = makeProvider("gemini", async () => {
      turn += 1;
      if (turn === 1) return { content: "", model: "m", toolCalls: [{ id: "s1", name: "search_text", arguments: { query: "foo" } }] };
      if (turn === 2) return { content: "", model: "m", toolCalls: [{ id: "s2", name: "search_text", arguments: { query: "foo" } }] };
      if (turn === 3) return { content: "", model: "m", toolCalls: [{ id: "s3", name: "search_text", arguments: { query: "bar" } }] };
      return { content: "Done.", model: "m" };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    const res = await orchestrator.startTask("t-idem", "Find foo", "gemini", "m");
    expect(res.content).toBe("Done.");
    expect(searchSpy).toHaveBeenCalledTimes(2);

    const toolMsgs = orchestrator.getCurrentTask()!.messages.filter(m => m.role === "tool");
    expect(toolMsgs[1].content).toContain("Operação já executada no turno 1; o resultado é o abaixo e não mudou:");
    expect(toolMsgs[2].content).toContain("Duas buscas seguidas sem resultado.");
    expect(toolMsgs[2].content).toContain("Termos já tentados: foo, bar.");
  });
});
