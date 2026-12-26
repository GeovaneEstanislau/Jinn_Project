import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
vi.mock("vscode", () => ({ workspace: {}, window: {} }));
import { WorkspaceService } from "../src/workspace/workspaceService";

describe("WorkspaceService.searchText noise filtering", () => {
  it("excludes lockfiles, build/cache directories, and binary artifacts from searchText while allowing explicit readFile", async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-filter-"));
    const needle = "JINN_UNIQUE_NEEDLE";

    await fs.writeFile(path.join(tmpRoot, "Cargo.lock"), needle, "utf8");
    await fs.writeFile(path.join(tmpRoot, "package-lock.json"), needle, "utf8");
    await fs.mkdir(path.join(tmpRoot, ".vite"), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, ".vite", "cache.js"), needle, "utf8");
    await fs.mkdir(path.join(tmpRoot, "target"), { recursive: true });
    await fs.writeFile(path.join(tmpRoot, "target", "out.txt"), needle, "utf8");
    await fs.writeFile(path.join(tmpRoot, "notes.md"), `Valid match: ${needle}`, "utf8");

    const ws = new WorkspaceService(tmpRoot);
    const searchRes = await ws.searchText(needle);
    expect(searchRes.ok).toBe(true);
    if (searchRes.ok) {
      expect(searchRes.value).toHaveLength(1);
      expect(searchRes.value[0].path).toBe("notes.md");
    }

    const explicitRead = await ws.readFile("Cargo.lock");
    expect(explicitRead.ok).toBe(true);
    if (explicitRead.ok) {
      expect(explicitRead.value).toBe(needle);
    }

    await fs.rm(tmpRoot, { recursive: true, force: true });
  });
});
