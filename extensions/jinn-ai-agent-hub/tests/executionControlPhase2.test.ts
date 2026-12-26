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

describe("Execution Control Phase 2: tolerant match, BOM/EOL, replace_lines, pagination, and progress hash", () => {
  it("applies tolerant whitespace/tab match and reports ambiguous N occurrences", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-tol-"));
    await fs.writeFile(path.join(tmpRoot, "a.ts"), "function foo() {  \n\treturn 1;\n}\n", "utf8");
    const ws = new WorkspaceService(tmpRoot);

    const okRes = await ws.prepareReplaceInFile("a.ts", [
      { search: "function foo() {\n  return 1;\n}", replace: "function foo() {\n  return 2;\n}" }
    ]);
    expect(okRes.ok).toBe(true);

    await fs.writeFile(path.join(tmpRoot, "dup.ts"), "const x = 1;\nconst x = 1;\n", "utf8");
    const ambigRes = await ws.prepareReplaceInFile("dup.ts", [
      { search: "const  x = 1;", replace: "const x = 2;" }
    ]);
    expect(ambigRes.ok).toBe(false);
    if (!ambigRes.ok) {
      expect(ambigRes.message).toContain("anchor aparece 2 vezes");
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("preserves UTF-8 BOM and absence of final newline", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-bom-"));
    await fs.writeFile(path.join(tmpRoot, "bom.ts"), "\uFEFFconst a = 1;\r\nconst b = 2;", "utf8");
    const ws = new WorkspaceService(tmpRoot);

    const res = await ws.prepareReplaceInFile("bom.ts", [
      { search: "const a = 1;", replace: "const a = 9;" }
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.modified.startsWith("\uFEFF")).toBe(true);
      expect(res.value.modified.endsWith("const b = 2;")).toBe(true);
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("supports replace_lines with hash guard and rejects out-of-scope paths", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-lines-"));
    await fs.writeFile(path.join(tmpRoot, "lines.ts"), "l1\nl2\nl3\n", "utf8");
    const ws = new WorkspaceService(tmpRoot);

    const okRes = await ws.prepareReplaceLines("lines.ts", 2, 2, "l2-updated");
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.value.modified).toBe("l1\nl2-updated\nl3\n");
    }

    const staleRes = await ws.prepareReplaceLines("lines.ts", 2, 2, "x", "deadbeef");
    expect(staleRes.ok).toBe(false);

    const outsideRes = await ws.prepareReplaceLines("../outside.ts", 1, 1, "x");
    expect(outsideRes.ok).toBe(false);

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("paginates readFile with offset/limit and truncation notice", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-page-"));
    await fs.writeFile(path.join(tmpRoot, "big.txt"), "1\n2\n3\n4\n5", "utf8");
    const ws = new WorkspaceService(tmpRoot);

    const page1 = await ws.readFile("big.txt", 1, 2);
    expect(page1.ok).toBe(true);
    if (page1.ok) {
      expect(page1.value).toContain("1\n2");
      expect(page1.value).toContain("[truncado: exibindo linhas 1–2 de 5; use offset=3 para continuar]");
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("triggers progress guard after 3 consecutive identical state hashes", async () => {
    const readFileSpy = vi.fn(async () => ({ ok: true as const, value: "same" }));
    const workspace = {
      assessRead: () => ({ level: "LOW_RISK_AUTO" as const, reason: "ok" }),
      readFile: readFileSpy
    } as any;

    let turns = 0;
    const provider = makeProvider("gemini", async () => {
      turns += 1;
      return { content: "", model: "m", toolCalls: [{ id: `r${turns}`, name: "read_file", arguments: { path: "same.ts" } }] };
    });

    const registry = new ProviderRegistry();
    registry.register(provider);
    const router = new AgentRouter(registry, 0);
    const logger = { info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
    const continuity = new ContinuityManager(logger);
    const orchestrator = new AgentOrchestrator(router, logger, workspace, {} as any, continuity);

    await orchestrator.startTask("t-prog", "Read same.ts", "gemini", "m");
    expect(orchestrator.getState()).toBe("FAILED");
    expect(turns).toBe(4);
    expect(orchestrator.getCurrentTask()?.evidences.some(e => e.includes("Progress guard triggered"))).toBe(true);
  });
});
