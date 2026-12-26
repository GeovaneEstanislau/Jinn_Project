import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({
  workspace: { workspaceFolders: [] },
  window: { createOutputChannel: () => ({ appendLine: () => {}, show: () => {} }) }
}));
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { AIProvider, ProviderRequestError } from "../src/providers/providerTypes";
import { AgentRouter } from "../src/router/agentRouter";
import { WorkspaceService } from "../src/workspace/workspaceService";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { ContinuityManager } from "../src/router/continuityManager";
import { TerminalExecutor } from "../src/tools/terminalExecutor";
import { Logger } from "../src/core/logger";
import { GeminiAdapter } from "../src/providers/geminiAdapter";

const directories: string[] = [];
async function temporaryDirectory(): Promise<string> { const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-m3-")); directories.push(directory); return directory; }
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => fs.rm(directory, { recursive: true, force: true }))); });

describe("Jinn M3 surgical editing and resilient routing", () => {
  it("prepares a unique exact patch without writing to disk", async () => {
    const root = await temporaryDirectory(); await fs.writeFile(path.join(root, "sample.ts"), "export const value = 1;\n", "utf8");
    const workspace = new WorkspaceService(root); const preview = await workspace.prepareReplaceInFile("sample.ts", [{ search: "value = 1", replace: "value = 2" }]);
    expect(preview.ok && preview.value.diff).toContain("-export const value = 1;");
    expect(await fs.readFile(path.join(root, "sample.ts"), "utf8")).toContain("value = 1");
  });

  it("rejects absent and ambiguous SEARCH blocks", async () => {
    const root = await temporaryDirectory(); await fs.writeFile(path.join(root, "sample.ts"), "x\nx\n", "utf8"); const workspace = new WorkspaceService(root);
    expect((await workspace.prepareReplaceInFile("sample.ts", [{ search: "missing", replace: "y" }])).ok).toBe(false);
    expect((await workspace.prepareReplaceInFile("sample.ts", [{ search: "x", replace: "y" }])).ok).toBe(false);
  });

  it("retries transient primary failures then falls back in order", async () => {
    const primary: AIProvider = { id: "primary", displayName: "Primary", async listModels() { return []; }, async checkHealth() { return { available: true, checkedAt: Date.now() }; }, async complete() { throw new ProviderRequestError("rate limited", 429, 0); } };
    const fallback: AIProvider = { id: "fallback", displayName: "Fallback", async listModels() { return []; }, async checkHealth() { return { available: true, checkedAt: Date.now() }; }, async complete() { return { content: "fallback response", model: "fallback-model" }; } };
    const registry = new ProviderRegistry(); registry.register(primary); registry.register(fallback);
    const router = new AgentRouter(registry, 1, async () => {});
    await expect(router.complete("primary", { model: "model", messages: [{ role: "user", content: "hello" }] }, undefined, ["fallback"])).resolves.toMatchObject({ content: "fallback response" });
  });

  it("falls back immediately when a managed-provider quota is exhausted", async () => {
    let attempts = 0;
    const quotaLimited: AIProvider = { id: "managed", displayName: "Managed", async listModels() { return []; }, async checkHealth() { return { available: true, checkedAt: Date.now() }; }, async complete() { attempts += 1; throw new ProviderRequestError("quota exhausted", 402, undefined, "quota_exceeded"); } };
    const fallback: AIProvider = { id: "byok", displayName: "BYOK", async listModels() { return []; }, async checkHealth() { return { available: true, checkedAt: Date.now() }; }, async complete() { return { content: "local fallback", model: "byok-model" }; } };
    const registry = new ProviderRegistry(); registry.register(quotaLimited); registry.register(fallback);
    await expect(new AgentRouter(registry, 2, async () => {}).complete("managed", { model: "model", messages: [{ role: "user", content: "hello" }] }, undefined, ["byok"])).resolves.toMatchObject({ content: "local fallback" });
    expect(attempts).toBe(1);
  });

  it("sends the canonical surgical system prompt to the provider", async () => {
    let request: any;
    const provider: AIProvider = { id: "capture", displayName: "Capture", async listModels() { return []; }, async checkHealth() { return { available: true, checkedAt: Date.now() }; }, async complete(value) { request = value; return { content: "done", model: value.model }; } };
    const registry = new ProviderRegistry(); registry.register(provider);
    await new AgentOrchestrator(new AgentRouter(registry), new Logger()).startTask("prompt-task", "Inspect only what is needed", "capture", "model");
    expect(request.messages[0]).toMatchObject({ role: "system" });
    expect(request.messages[0].content).toContain("SURGICAL PRECISION");
    expect(request.messages[0].content).toContain("replace_in_file");
  });

  it("continues automatically after an approved patch until the provider completes", async () => {
    const root = await temporaryDirectory(); await fs.writeFile(path.join(root, "sample.ts"), "export const value = 1;\n", "utf8");
    let calls = 0;
    const provider: AIProvider = { id: "sequence", displayName: "Sequence", async listModels() { return []; }, async checkHealth() { return { available: true, checkedAt: Date.now() }; }, async complete(request) { calls += 1; return calls === 1 ? { content: "patch it", model: request.model, toolCalls: [{ id: "patch-1", name: "replace_in_file", arguments: { path: "sample.ts", blocks: [{ search: "value = 1", replace: "value = 2" }] } }] } : { content: "Patch applied and verified.", model: request.model }; } };
    const registry = new ProviderRegistry(); registry.register(provider);
    const orchestrator = new AgentOrchestrator(new AgentRouter(registry), new Logger(), new WorkspaceService(root), new TerminalExecutor(new Logger()), new ContinuityManager(new Logger(), path.join(root, ".state")));
    await orchestrator.startTask("resume-task", "Update value", "sequence", "model");
    expect(orchestrator.getState()).toBe("WAITING_FOR_APPROVAL");
    await orchestrator.resolveApproval(true);
    expect(await fs.readFile(path.join(root, "sample.ts"), "utf8")).toContain("value = 2");
    expect(calls).toBe(2);
    expect(orchestrator.getState()).toBe("COMPLETED");
  });

  it("normalizes Gemini model IDs and sanitizes HTTP error details", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: { message: "models/gemini-2.5-flash was not found; key=AIzaSensitiveValue" } }), { status: 404, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    const secrets = { get: async () => "AIzaSensitiveValue" } as any;
    const adapter = new GeminiAdapter(secrets);
    await expect(adapter.complete({ model: "models/gemini-2.5-flash", messages: [{ role: "user", content: "hello" }] })).rejects.toThrow(/Gemini returned HTTP 404.*not found/);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/v1beta/models/gemini-2.5-flash:generateContent");
    expect(String(fetchMock.mock.calls[0][0])).not.toContain("models/models/");
    await expect(adapter.complete({ model: "models/gemini-2.5-flash", messages: [{ role: "user", content: "hello" }] })).rejects.not.toThrow(/AIzaSensitiveValue/);
    vi.unstubAllGlobals();
  });
});