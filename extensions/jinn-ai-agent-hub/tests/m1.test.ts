import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  window: { createOutputChannel: () => ({ appendLine: () => {}, show: () => {} }) },
  workspace: { workspaceFolders: [] }
}));

import * as vscode from "vscode";

import { Logger } from "../src/core/logger";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { MockAdapter } from "../src/providers/mockAdapter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AgentRouter } from "../src/router/agentRouter";
import { ContinuityManager } from "../src/router/continuityManager";
import { TerminalExecutor } from "../src/tools/terminalExecutor";
import { WorkspaceService } from "../src/workspace/workspaceService";

const temporaryDirectories: string[] = [];
const temporaryDirectory = async (): Promise<string> => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-m1-"));
  temporaryDirectories.push(directory);
  return directory;
};

afterEach(async () => { await Promise.all(temporaryDirectories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true }))); });

describe("Jinn AI Agent Hub — M1 Developer Agent Foundation", () => {
  const logger = new Logger();

  it("registers and routes independent providers", async () => {
    const registry = new ProviderRegistry();
    registry.register(new MockAdapter("provider-a", "Provider A"));
    registry.register(new MockAdapter("provider-b", "Provider B"));
    expect(registry.list()).toHaveLength(2);
    const response = await new AgentRouter(registry).complete("provider-a", { model: "mock-model-v1", messages: [{ role: "user", content: "Hello Jinn" }] });
    expect(response.content).toContain("Acknowledged");
  });

  it("blocks sensitive and excluded workspace paths before reading", async () => {
    const root = await temporaryDirectory();
    await fs.writeFile(path.join(root, "visible.ts"), "export const visible = true;", "utf8");
    await fs.mkdir(path.join(root, "node_modules"));
    const workspace = new WorkspaceService(root);
    expect(workspace.assessRead(".env.local").level).toBe("BLOCKED");
    expect(workspace.assessRead("node_modules/pkg/index.js").level).toBe("BLOCKED");
    expect(workspace.assessRead("visible.ts").level).toBe("LOW_RISK_AUTO");
    expect((await workspace.readFile(".env.local")).ok).toBe(false);
  });

  it("lists and searches workspace files without traversing excluded directories", async () => {
    const root = await temporaryDirectory();
    await fs.mkdir(path.join(root, "src"));
    await fs.mkdir(path.join(root, "dist"));
    await fs.writeFile(path.join(root, "src", "sample.ts"), "const needle = 1;", "utf8");
    await fs.writeFile(path.join(root, "dist", "ignored.js"), "needle", "utf8");
    const workspace = new WorkspaceService(root);
    const tree = await workspace.listTree(); const matches = await workspace.searchText("needle");
    expect(tree.ok && tree.value.some(entry => entry.path === "src/sample.ts")).toBe(true);
    expect(tree.ok && tree.value.some(entry => entry.path.startsWith("dist/"))).toBe(false);
    expect(matches.ok && matches.value).toEqual([{ path: "src/sample.ts", line: 1, preview: "const needle = 1;" }]);
  });

  it("requires approval for writes and applies the reviewed diff only after approval", async () => {
    const root = await temporaryDirectory();
    const registry = new ProviderRegistry(); registry.register(new MockAdapter("mock", "Mock"));
    const continuity = new ContinuityManager(logger, path.join(root, ".jinn-state"));
    const orchestrator = new AgentOrchestrator(new AgentRouter(registry), logger, new WorkspaceService(root), new TerminalExecutor(logger), continuity);
    await orchestrator.startTask("write-task", "Create a file", "mock", "mock-model-v1");
    await orchestrator.handleToolCall({ id: "call-write", name: "write_file", arguments: { path: "src/new.ts", content: "export const value = 1;" } });
    expect(orchestrator.getState()).toBe("WAITING_FOR_APPROVAL");
    await expect(fs.access(path.join(root, "src", "new.ts"))).rejects.toThrow();
    await orchestrator.resolveApproval(true);
    expect(await fs.readFile(path.join(root, "src", "new.ts"), "utf8")).toContain("value = 1");
    expect(continuity.getCheckpoint()?.operations[0].status).toBe("COMPLETED");
  });

  it("records rejection without writing a proposed file", async () => {
    const root = await temporaryDirectory();
    const registry = new ProviderRegistry(); registry.register(new MockAdapter("mock", "Mock"));
    const continuity = new ContinuityManager(logger, path.join(root, ".jinn-state"));
    const orchestrator = new AgentOrchestrator(new AgentRouter(registry), logger, new WorkspaceService(root), new TerminalExecutor(logger), continuity);
    await orchestrator.startTask("reject-task", "Reject a write", "mock", "mock-model-v1");
    await orchestrator.handleToolCall({ id: "call-reject", name: "write_file", arguments: { path: "readme.md", content: "no" } });
    await orchestrator.resolveApproval(false);
    await expect(fs.access(path.join(root, "readme.md"))).rejects.toThrow();
    expect(continuity.getCheckpoint()?.operations[0].status).toBe("REJECTED");
  });

  it("classifies destructive, build, and diagnostic terminal commands", () => {
    const terminal = new TerminalExecutor(logger);
    expect(terminal.assessCommand("rm -rf /").level).toBe("BLOCKED");
    expect(terminal.assessCommand("npm test").level).toBe("REQUIRE_APPROVAL");
    expect(terminal.assessCommand("git status").level).toBe("LOW_RISK_AUTO");
  });

  it("persists canonical state and prevents duplicate operations across provider transfer", async () => {
    const root = await temporaryDirectory();
    const storage = path.join(root, ".jinn-state");
    const managerA = new ContinuityManager(logger, storage);
    await managerA.saveCheckpoint({ taskId: "continuity-task", goal: "Inspect", status: "IN_PROGRESS", messages: [{ role: "user", content: "inspect" }], operations: [], completedToolCalls: [], lastConfirmedCheckpoint: 0, providerId: "provider-a" });
    const first = await managerA.registerOperation({ operationId: "op-1", idempotencyKey: "same-operation", toolCallId: "call-1", name: "read_file", arguments: { path: "src/index.ts" }, risk: { level: "LOW_RISK_AUTO", reason: "read" }, summary: "Read src/index.ts", status: "PENDING" });
    await managerA.updateOperation(first.operationId, "COMPLETED", "content");
    const managerB = new ContinuityManager(logger, storage);
    await managerB.loadCheckpoint("continuity-task");
    const duplicate = await managerB.registerOperation({ ...first, operationId: "op-2", status: "PENDING" });
    expect(duplicate.operationId).toBe("op-1");
    const reconciled = await managerB.reconcileAndTransfer("provider-b");
    expect(reconciled.providerId).toBe("provider-b");
    expect(reconciled.operations).toHaveLength(1);
    expect(reconciled.completedToolCalls).toEqual(["call-1"]);
  });

  it("permits allowedExternalRoots and blocks unauthorized external paths and partial prefix bypasses", async () => {
    const root = await temporaryDirectory();
    const externalRoot = await temporaryDirectory();
    const externalFile = path.join(externalRoot, "external.md");
    await fs.writeFile(externalFile, "external content", "utf8");

    const vscodeConfigMock: Record<string, any> = { allowedExternalRoots: [externalRoot] };
    (vscode.workspace as any).getConfiguration = () => ({
      get: (key: string) => vscodeConfigMock[key]
    });

    const workspace = new WorkspaceService(root);
    // Unauthorized external path should be blocked
    const unauthorizedPath = path.join(os.tmpdir(), "unauthorized.md");
    expect(workspace.assessRead(unauthorizedPath).level).toBe("BLOCKED");

    // Partial prefix bypass (e.g. externalRoot + "-fake") should be blocked
    const fakePrefixPath = externalRoot + "-fake";
    expect(workspace.assessRead(fakePrefixPath).level).toBe("BLOCKED");

    // Authorized external path via allowedExternalRoots should be allowed
    expect(workspace.assessRead(externalFile).level).toBe("LOW_RISK_AUTO");
    const readRes = await workspace.readFile(externalFile);
    expect(readRes.ok).toBe(true);
    expect(readRes.value).toBe("external content");
  });
});
