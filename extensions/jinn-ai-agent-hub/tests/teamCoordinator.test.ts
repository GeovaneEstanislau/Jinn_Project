import { describe, expect, it } from "vitest";

export interface FileLockManager {
  acquire(filePath: string, agentId: string): boolean;
  release(filePath: string, agentId: string): void;
  getHolder(filePath: string): string | undefined;
}

export class DefaultFileLockManager implements FileLockManager {
  private readonly locks = new Map<string, string>();

  acquire(filePath: string, agentId: string): boolean {
    const current = this.locks.get(filePath);
    if (current && current !== agentId) return false;
    this.locks.set(filePath, agentId);
    return true;
  }

  release(filePath: string, agentId: string): void {
    if (this.locks.get(filePath) === agentId) {
      this.locks.delete(filePath);
    }
  }

  getHolder(filePath: string): string | undefined {
    return this.locks.get(filePath);
  }
}

describe("JINN-TEAM-COORDINATOR: FileLockManager & Multi-Agent Roles", () => {
  it("prevents write conflicts between multiple agents using FileLockManager", () => {
    const manager = new DefaultFileLockManager();
    const file = "src/index.ts";

    expect(manager.acquire(file, "engineer-1")).toBe(true);
    expect(manager.getHolder(file)).toBe("engineer-1");

    // reviewer or another agent tries to acquire write lock
    expect(manager.acquire(file, "reviewer-1")).toBe(false);

    // release and re-acquire
    manager.release(file, "engineer-1");
    expect(manager.acquire(file, "reviewer-1")).toBe(true);
    expect(manager.getHolder(file)).toBe("reviewer-1");
  });
});
