import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { WorkspaceService } from "../src/workspace/workspaceService";

describe("WorkspaceService.prepareReplaceInFile CRLF normalization and enriched diagnostics", () => {
  it("matches LF search blocks against CRLF files and preserves CRLF line endings", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-crlf-"));
    const filePath = path.join(tmpRoot, "sample.ts");
    await fs.writeFile(filePath, "const a = 1;\r\nconst b = 2;\r\nconst c = 3;\r\n", "utf8");

    const ws = new WorkspaceService(tmpRoot);
    const preview = await ws.prepareReplaceInFile("sample.ts", [
      { search: "const a = 1;\nconst b = 2;", replace: "const a = 10;\nconst b = 20;" }
    ]);

    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.value.modified).toBe("const a = 10;\r\nconst b = 20;\r\nconst c = 3;\r\n");
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });

  it("returns closest line numbers and probable cause when anchor does not match", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-diag-"));
    const filePath = path.join(tmpRoot, "sample.ts");
    await fs.writeFile(filePath, "function helloWorld() {\n  return 42;\n}\n", "utf8");

    const ws = new WorkspaceService(tmpRoot);
    const preview = await ws.prepareReplaceInFile("sample.ts", [
      { search: "function helloWorld() {\n  return 99;\n}", replace: "function helloWorld() {\n  return 100;\n}" }
    ]);

    expect(preview.ok).toBe(false);
    if (!preview.ok) {
      expect(preview.message).toContain("Probable cause:");
      expect(preview.message).toContain("L1:");
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });
});
