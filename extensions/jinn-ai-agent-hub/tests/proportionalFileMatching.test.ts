import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { WorkspaceService } from "../src/workspace/workspaceService";

describe("WorkspaceService.findFilesByProportionalScore", () => {
  it("scores exact match as 1.0, ranks %jinn_evolution% above test files, and excludes Cargo.lock/.vite", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-prop-"));
    await fs.writeFile(path.join(tmpRoot, "JINN_EVOLUTION.md"), "# Evolution", "utf8");
    await fs.writeFile(path.join(tmpRoot, "jinn_evolution.test.ts"), "test", "utf8");
    await fs.writeFile(path.join(tmpRoot, "Cargo.lock"), "JINN_EVOLUTION", "utf8");
    await fs.mkdir(path.join(tmpRoot, ".vite"), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, ".vite", "JINN_EVOLUTION.js"), "x", "utf8");

    const ws = new WorkspaceService(tmpRoot);

    const exact = await ws.findFilesByProportionalScore("JINN_EVOLUTION.md");
    expect(exact[0]).toEqual({ path: "JINN_EVOLUTION.md", score: 1 });

    const sub = await ws.findFilesByProportionalScore("%jinn_evolution%");
    expect(sub.some(s => s.path === "Cargo.lock" || s.path.includes(".vite"))).toBe(false);
    expect(sub[0].path).toBe("JINN_EVOLUTION.md");
    expect(sub[0].score).toBeGreaterThan(sub[1].score);

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });
});
