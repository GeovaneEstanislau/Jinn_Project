
import { describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: () => ({
      get: (key: string) => key === "maxOutputTokens" ? 16384 : (key === "allowedExternalRoots" ? [] : undefined)
    }),
    workspaceFolders: []
  },
  window: {
    showTextDocument: async () => ({ revealRange: vi.fn(), setDecorations: vi.fn() }),
    createTextEditorDecorationType: () => ({ dispose: () => {} })
  },
  Uri: { file: (p: string) => ({ fsPath: p }) },
  Range: class { constructor(public s: number, public sc: number, public e: number, public ec: number) {} },
  ViewColumn: { One: 1 },
  TextEditorRevealType: { InCenter: 1 },
}));

import * as path from "path";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as vscode from "vscode";
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { highlightLiveEdit } from "../src/workspace/editorTracker";

describe("MaxOutputTokens and EditorTracker consolidation", () => {
  it("passes maxOutputTokens from configuration to provider request", async () => {
    const registry = new ProviderRegistry();
    let capturedRequest: any;
    registry.register({
      id: "test-provider",
      displayName: "Test",
      listModels: async () => [],
      checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
      complete: async (req) => { capturedRequest = req; return { content: "ok", model: req.model }; }
    });

    const router = new AgentRouter(registry);
    await router.complete("test-provider", { model: "test-model", messages: [] });
    expect(capturedRequest.maxOutputTokens).toBe(16384);
  });

  it("editorTracker normalizes paths and validates allowedExternalRoots", async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-editor-test-"));
    const filePath = path.join(tmpDir, "test.ts");
    await fs.writeFile(filePath, "const a = 1;\n", "utf8");

    (vscode.workspace as any).getConfiguration = () => ({
      get: (key: string) => key === "allowedExternalRoots" ? [tmpDir] : undefined
    });

    let openedUri: any;
    (vscode.workspace as any).openTextDocument = async (uri: any) => {
      openedUri = uri;
      return {
        lineCount: 2,
        lineAt: () => ({ text: "const a = 2;" }),
        getText: () => "const a = 1;\n"
      };
    };

    await highlightLiveEdit(undefined, { path: filePath, original: "const a = 1;", modified: "const a = 2;", diff: "", risk: { level: "LOW_RISK_AUTO", reason: "ok" } });
    expect(openedUri.fsPath).toBe(path.resolve(filePath));

    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-outside-"));
    const outsideFile = path.join(outsideDir, "outside.ts");
    await fs.writeFile(outsideFile, "hack", "utf8");

    await expect(
      highlightLiveEdit(undefined, { path: outsideFile, original: "", modified: "hack", diff: "", risk: { level: "BLOCKED", reason: "blocked" } })
    ).rejects.toThrow();
  });
});
