import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { WorkspaceService } from "../src/workspace/workspaceService";

describe("Resolução de .md ambíguos - retorno de candidatos sem chute em read_file", () => {
  let tmpRoot: string;

  beforeEach(async () => {
    tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-md-ambig-"));
    await fs.mkdir(path.join(tmpRoot, "docs"), { recursive: true });

    await fs.writeFile(path.join(tmpRoot, "docs/JINN_EVOLUTION.md"), "# Evolution\n", "utf8");
    await fs.writeFile(
      path.join(tmpRoot, "docs/JINN_EVOLUTION_NOTES.md"),
      "# Evolution Notes\n",
      "utf8"
    );
  });

  afterEach(async () => {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("retorna candidatos em vez de disparar read_file quando dois .md têm proximidade equivalente", async () => {
    const ws = new WorkspaceService(tmpRoot);
    const resolution = await ws.resolveScopedTarget("jinn_evolution");

    expect(resolution.status).toBe("ambiguous");
    expect(resolution.resolvedPath).toBeUndefined();
    expect(resolution.candidates).toEqual([
      "docs/JINN_EVOLUTION.md",
      "docs/JINN_EVOLUTION_NOTES.md",
    ]);
  });
});
