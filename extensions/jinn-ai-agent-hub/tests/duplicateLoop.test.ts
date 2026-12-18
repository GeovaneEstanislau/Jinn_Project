import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({
  workspace: { workspaceFolders: [] },
  window: { createOutputChannel: () => ({ appendLine: () => {}, show: () => {} }) }
}));
import { Logger } from "../src/core/logger";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { AIProvider } from "../src/providers/providerTypes";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AgentRouter } from "../src/router/agentRouter";
import { ContinuityManager } from "../src/router/continuityManager";
import { TerminalExecutor } from "../src/tools/terminalExecutor";
import { WorkspaceService } from "../src/workspace/workspaceService";

const directories: string[] = [];
async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-dup-"));
  directories.push(directory);
  return directory;
}
afterEach(async () => {
  await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true })));
});

describe("AgentOrchestrator duplicate operation loop prevention", () => {
  it("guides on first duplicate after replace_in_file and completes cleanly on second consecutive duplicate", async () => {
    const root = await temporaryDirectory();
    await fs.writeFile(path.join(root, "sample.ts"), "export const value = 1;\n", "utf8");
    const patchArgs = { path: "sample.ts", blocks: [{ search: "value = 1", replace: "value = 2" }] };
    let calls = 0;
    const provider: AIProvider = {
      id: "dup-loop",
      displayName: "DupLoop",
      async listModels() { return []; },
      async checkHealth() { return { available: true, checkedAt: Date.now() }; },
      async complete(request) {
        calls += 1;
        return {
          content: "applying patch",
          model: request.model,
          toolCalls: [{ id: `patch-${calls}`, name: "replace_in_file", arguments: patchArgs }]
        };
      }
    };
    const registry = new ProviderRegistry();
    registry.register(provider);
    const orchestrator = new AgentOrchestrator(
      new AgentRouter(registry),
      new Logger(),
      new WorkspaceService(root),
      new TerminalExecutor(new Logger()),
      new ContinuityManager(new Logger(), path.join(root, ".state"))
    );

    await orchestrator.startTask("dup-task", "Update value", "dup-loop", "model");
    expect(orchestrator.getState()).toBe("WAITING_FOR_APPROVAL");
    await orchestrator.resolveApproval(true);

    expect(orchestrator.getState()).toBe("COMPLETED");
    expect(calls).toBe(3);
    const task = orchestrator.getCurrentTask();
    expect(task?.evidences.some(e => e.includes("Stopped after 12 model turns."))).toBe(false);
    expect(task?.messages.some(m =>
      m.role === "tool" &&
      m.content.includes("This exact operation has already been applied successfully. Do NOT repeat this tool call.")
    )).toBe(true);
  });

  it("still ends as FAILED at maxTurns when no write operation was completed", async () => {
    const root = await temporaryDirectory();
    await fs.writeFile(path.join(root, "sample.ts"), "export const value = 1;\n", "utf8");
    let calls = 0;
    const provider: AIProvider = {
      id: "fail-loop",
      displayName: "FailLoop",
      async listModels() { return []; },
      async checkHealth() { return { available: true, checkedAt: Date.now() }; },
      async complete(request) {
        calls += 1;
        return {
          content: "reading again",
          model: request.model,
          toolCalls: [{ id: `read-${calls}`, name: "read_file", arguments: { path: "sample.ts" } }]
        };
      }
    };
    const registry = new ProviderRegistry();
    registry.register(provider);
    const orchestrator = new AgentOrchestrator(
      new AgentRouter(registry),
      new Logger(),
      new WorkspaceService(root),
      new TerminalExecutor(new Logger()),
      new ContinuityManager(new Logger(), path.join(root, ".state"))
    );

    await orchestrator.startTask("fail-task", "Keep failing", "fail-loop", "model");

    expect(orchestrator.getState()).toBe("FAILED");
    expect(calls).toBeLessThanOrEqual(12);
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("Progress guard triggered") || e.includes("Stopped after 12 model turns."))).toBe(true);
  });
});
