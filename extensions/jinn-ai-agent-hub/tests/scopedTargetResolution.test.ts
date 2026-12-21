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

describe("WorkspaceService.resolveScopedTarget and ambiguity guard", () => {
  it("resolves exact match and similarity match in active scope", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-scope-"));
    await fs.writeFile(path.join(tmpRoot, "JINN_EVOLUTION.md"), "# Evolution", "utf8");
    const ws = new WorkspaceService(tmpRoot);

    const exact = await ws.resolveScopedTarget("JINN_EVOLUTION.md");
    expect(exact.status).toBe("exact");
    expect(exact.resolvedPath).toBe("JINN_EVOLUTION.md");

    const fuzzy = await ws.resolveScopedTarget("jinnevolution");
    expect(fuzzy.status).toBe("matched");
    expect(fuzzy.resolvedPath).toBe("JINN_EVOLUTION.md");

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("halts loop immediately on ambiguous candidates in orchestrator", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-ambig-"));
    await fs.mkdir(path.join(tmpRoot, "a"), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, "b"), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, "a", "notes.md"), "a", "utf8");
    await fs.writeFile(path.join(tmpRoot, "b", "notes.md"), "b", "utf8");

    const ws = new WorkspaceService(tmpRoot);
    let turns = 0;
    const provider = makeProvider("gemini", async () => {
      turns += 1;
      return { content: "", model: "m", toolCalls: [{ id: `c${turns}`, name: "read_file", arguments: { path: "notes.md" } }] };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, ws, {} as any, continuity);

    await orchestrator.startTask("t-ambig", "Read notes.md", "gemini", "m");
    expect(orchestrator.getState()).toBe("FAILED");
    expect(turns).toBe(1);
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("Ambiguous target"))).toBe(true);

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });
});
