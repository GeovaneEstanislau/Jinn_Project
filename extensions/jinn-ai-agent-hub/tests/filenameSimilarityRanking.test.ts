import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { WorkspaceService } from "../src/workspace/workspaceService";

describe("Busca por padrão %nome_do_arquivo% - desempate de candidatos", () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-rank-"));

    await fs.mkdir(path.join(tmpRoot, "extensions/jinn-ai-agent-hub/tests"), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, ".vite/vitest"), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, "target/debug"), { recursive: true });

    await fs.writeFile(path.join(tmpRoot, "JINN_EVOLUTION.md"), "# Evolução\n", "utf8");
    await fs.writeFile(
      path.join(tmpRoot, "extensions/jinn-ai-agent-hub/tests/scopedTargetResolution.test.ts"),
      'const target = "JINN_EVOLUTION.md";\n',
      "utf8"
    );
    await fs.writeFile(path.join(tmpRoot, "Cargo.lock"), "# jinn_evolution\n", "utf8");
    await fs.writeFile(path.join(tmpRoot, ".vite/vitest/jinn_evolution.json"), "{}", "utf8");
    await fs.writeFile(path.join(tmpRoot, "target/debug/jinn_evolution.bin"), "bin", "utf8");
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("prioriza JINN_EVOLUTION.md acima de scopedTargetResolution.test.ts na busca por %jinn_evolution%", async () => {
    const ws = new WorkspaceService(tmpRoot);
    const ranked = await ws.findFilesByProportionalScore("%jinn_evolution%");

    expect(ranked.length).toBeGreaterThanOrEqual(1);
    expect(ranked[0].path).toBe("JINN_EVOLUTION.md");
    expect(ranked[0].score).toBeGreaterThanOrEqual(0.9);

    expect(ranked.some((r) => r.path === "Cargo.lock")).toBe(false);
    expect(ranked.some((r) => r.path.startsWith(".vite/"))).toBe(false);
    expect(ranked.some((r) => r.path.startsWith("target/"))).toBe(false);
  });
});
