import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: { getConfiguration: () => ({ get: () => [] }) } }));
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { WorkspaceService } from "../src/workspace/workspaceService";
import { computeHighlightRange } from "../src/extension/editorTracker";
import { isWebviewMessage } from "../src/ui/uiProtocol";

describe("Resilience, clean routing, and editor tracking", () => {
  it("does not silently fall back to anthropic when selected provider fails", async () => {
    const registry = new ProviderRegistry();
    const anthropicComplete = vi.fn();
    registry.register({
      id: "ollama",
      displayName: "Ollama Local",
      listModels: async () => [],
      checkHealth: async () => ({ available: false, checkedAt: Date.now(), reason: "Ollama offline" }),
      complete: vi.fn(),
      stream: vi.fn()
    });
    registry.register({
      id: "anthropic",
      displayName: "Anthropic",
      listModels: async () => [],
      checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
      complete: anthropicComplete,
      stream: vi.fn()
    });

    const router = new AgentRouter(registry, 0);
    await expect(router.complete("ollama", { model: "llama3.2", messages: [{ role: "user", content: "hi" }] })).rejects.toThrow("Ollama offline");
    expect(anthropicComplete).not.toHaveBeenCalled();
  });

  it("returns recoverable EISDIR guidance when read_file targets a directory", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-eisdir-"));
    try {
      const ws = new WorkspaceService(tmpDir);
      const res = await ws.readFile(".");
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.message).toContain("directory, not a file");
        expect(res.message).toContain("list_tree");
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it("computes accurate LineRange for editor highlighting", () => {
    const content = "line0\nline1\nhello world\nline3";
    const range = computeHighlightRange(content, "hello world");
    expect(range).toEqual({ startLine: 2, startChar: 0, endLine: 2, endChar: 11 });
  });

  it("accepts clearApiKey and cancelTask in isWebviewMessage", () => {
    expect(isWebviewMessage({ type: "clearApiKey", providerId: "anthropic" })).toBe(true);
    expect(isWebviewMessage({ type: "cancelTask" })).toBe(true);
  });
});
