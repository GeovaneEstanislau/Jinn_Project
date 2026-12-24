import { describe, it, expect, vi } from "vitest";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { WorkspaceService } from "../src/workspace/workspaceService";
import { TerminalExecutor } from "../src/tools/terminalExecutor";
import { Logger } from "../src/core/logger";
import * as fs from "fs/promises";
import * as path from "path";
import * as os from "os";

vi.mock("vscode", () => ({
  window: {
    createOutputChannel: () => ({ appendLine: () => {}, show: () => {}, dispose: () => {} })
  },
  workspace: {
    getConfiguration: () => ({ get: () => undefined })
  }
}));

describe("JINN-AH-RECOVERY-011 Terminal Abort and Cancellation Integrity", () => {
  it("ensures recovery abort sets state to FAILED, is terminal, clears pending approval, and prevents subsequent tool execution", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-abort-test-"));
    const filePath = path.join(tmpDir, "target.ts");
    await fs.writeFile(filePath, "original content\n");

    const registry = new ProviderRegistry();
    let modelCallCount = 0;
    registry.register({
      id: "mock-provider",
      displayName: "Mock Provider",
      listModels: async () => [{ id: "m1", displayName: "m1" }],
      checkHealth: async () => ({ available: true }),
      complete: async () => {
        modelCallCount++;
        return {
          content: JSON.stringify({ action: "abort", reason: "Unrecoverable file state mismatch in recovery" }),
          model: "m1"
        };
      }
    });

    const router = new AgentRouter(registry);
    const logger = new Logger();
    const workspace = new WorkspaceService(tmpDir);
    const terminal = new TerminalExecutor(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal);

    await orchestrator.startTask("task-abort", "Fix target.ts", "mock-provider", "m1", []);

    // 1st failure (fails = 1) -> sets state to BLOCKED
    await orchestrator.handleToolCall({ id: "c1", name: "replace_in_file", arguments: { path: "target.ts", blocks: [{ search: "nonexistent1", replace: "new1" }] } });
    expect(orchestrator.getState()).toBe("BLOCKED");

    // 2nd failure (fails = 2) -> triggers recovery step which returns abort -> sets state to FAILED
    await orchestrator.handleToolCall({ id: "c1", name: "replace_in_file", arguments: { path: "target.ts", blocks: [{ search: "nonexistent2", replace: "new2" }] } });

    // Validate requirements:
    expect(orchestrator.getState()).toBe("FAILED");
    const task = orchestrator.getCurrentTask();
    expect(task?.state).toBe("FAILED");

    // handleToolCall does not overwrite FAILED with BLOCKED and early guard intercepts subsequent tools
    await orchestrator.handleToolCall({ id: "c2", name: "read_file", arguments: { path: "target.ts" } });
    expect(orchestrator.getState()).toBe("FAILED");

    // No write executed after abort
    const content = await fs.readFile(filePath, "utf-8");
    expect(content).toBe("original content\n");

    // pendingApproval cleared
    expect(task?.pendingApproval).toBeUndefined();

    // Evidences reflect recovery abort
    expect(task?.evidences.some(e => e.includes("RECOVERY_ABORTED"))).toBe(true);
  });

  it("stops execution and prevents subsequent tool calls in sequence when recovery aborts", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-seq-abort-"));
    const filePath = path.join(tmpDir, "target.ts");
    await fs.writeFile(filePath, "original content\n");

    const registry = new ProviderRegistry();
    let modelCallCount = 0;
    let subsequentToolExecuted = false;

    registry.register({
      id: "mock-provider",
      displayName: "Mock Provider",
      listModels: async () => [{ id: "m1", displayName: "m1" }],
      checkHealth: async () => ({ available: true }),
      complete: async () => {
        modelCallCount++;
        if (modelCallCount === 1) {
          return {
            content: "Try edits",
            model: "m1",
            toolCalls: [
              { id: "c1", name: "replace_in_file", arguments: { path: "target.ts", blocks: [{ search: "bad1", replace: "new1" }] } },
              { id: "c2", name: "replace_in_file", arguments: { path: "target.ts", blocks: [{ search: "bad2", replace: "new2" }] } },
              { id: "c3", name: "run_terminal", arguments: { command: "echo should-not-run" } }
            ]
          };
        } else if (modelCallCount === 2) {
          return {
            content: JSON.stringify({ action: "abort", reason: "Fatal error in recovery step" }),
            model: "m1"
          };
        }
        return { content: "done", model: "m1" };
      }
    });

    const router = new AgentRouter(registry);
    const logger = new Logger();
    const workspace = new WorkspaceService(tmpDir);
    const terminal = new TerminalExecutor(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal);

    // Override runCommand to check if c3 runs
    vi.spyOn(terminal, "runCommand").mockImplementation(async () => {
      subsequentToolExecuted = true;
      return { ok: true, value: { stdout: "", stderr: "", exitCode: 0 } };
    });

    const runPromise = orchestrator.startTask("task-seq-abort", "Fix target", "mock-provider", "m1", []);
    await runPromise.catch(() => {});

    expect(orchestrator.getState()).toBe("FAILED");
    expect(subsequentToolExecuted).toBe(false);
  });

  it("distinguishes manual user cancellation resulting in CANCELLED from recovery abort", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-cancel-test-"));
    const registry = new ProviderRegistry();
    let timer: NodeJS.Timeout | undefined;
    registry.register({
      id: "mock-provider",
      displayName: "Mock",
      listModels: async () => [{ id: "m1", displayName: "m1" }],
      checkHealth: async () => ({ available: true }),
      complete: async (_req, signal) => {
        await new Promise((resolve, reject) => {
          const onAbort = () => {
            if (timer) clearTimeout(timer);
            reject(signal?.reason ?? new Error("cancelled"));
          };
          signal?.addEventListener("abort", onAbort, { once: true });
          timer = setTimeout(() => {
            signal?.removeEventListener("abort", onAbort);
            resolve({ content: "done", model: "m1" });
          }, 500);
        });
        return { content: "done", model: "m1" };
      }
    });

    const router = new AgentRouter(registry);
    const logger = new Logger();
    const workspace = new WorkspaceService(tmpDir);
    const terminal = new TerminalExecutor(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, terminal);

    const runPromise = orchestrator.startTask("task-cancel", "Long task", "mock-provider", "m1", []);
    await new Promise(r => setTimeout(r, 20));
    orchestrator.cancelTask();
    await runPromise.catch(() => {});

    expect(orchestrator.getState()).toBe("CANCELLED");
    expect(orchestrator.getCurrentTask()?.state).toBe("CANCELLED");
  });
});



