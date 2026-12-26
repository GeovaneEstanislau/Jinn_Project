import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CONTINUITY_SCHEMA_VERSION,
  ContinuityManager,
  calculateDeliverableProgress,
  createUnknownGitState,
  inspectModifiedFile
} from "../src/router/continuityManager";

const noopLogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

describe("JINN-SUPERVISOR-STATE-002 — ContinuityManager State Engine", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-state-002-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("saves and reloads a versioned checkpoint atomically without orphan temp files", async () => {
    const manager = new ContinuityManager(noopLogger as any, tmpDir);
    await manager.saveCheckpoint({
      taskId: "T-001",
      goal: "Test atomic save",
      status: "IN_PROGRESS",
      messages: [],
      operations: [],
      completedToolCalls: [],
      lastConfirmedCheckpoint: 0,
      gitState: createUnknownGitState(123),
      metadata: { apiKey: "sk-1234567890123456789012345", note: "safe" }
    });

    const orphans = await manager.findOrphanTempFiles("T-001");
    expect(orphans).toEqual([]);

    const reloaded = new ContinuityManager(noopLogger as any, tmpDir);
    const result = await reloaded.loadCheckpointWithDiagnostics("T-001");
    expect(result.status).toBe("OK");
    expect(result.migrated).toBe(false);
    expect(result.state?.schemaVersion).toBe(CONTINUITY_SCHEMA_VERSION);
    expect(result.state?.gitState?.status).toBe("UNKNOWN");
    expect(result.state?.metadata?.apiKey).toBe("[REDACTED]");
    expect(result.state?.metadata?.note).toBe("safe");
  });

  it("detects orphan temp files without overwriting a valid checkpoint", async () => {
    const manager = new ContinuityManager(noopLogger as any, tmpDir);
    await manager.saveCheckpoint({
      taskId: "T-002",
      goal: "Original valid",
      status: "IN_PROGRESS",
      messages: [],
      operations: [],
      completedToolCalls: [],
      lastConfirmedCheckpoint: 0
    });
    await fs.writeFile(path.join(tmpDir, "T-002.json.tmp.999.1"), "{partial", "utf8");

    const result = await manager.loadCheckpointWithDiagnostics("T-002");
    expect(result.status).toBe("OK");
    expect(result.state?.goal).toBe("Original valid");
    expect(result.orphanTempFiles).toContain("T-002.json.tmp.999.1");
  });

  it("reports MISSING, CORRUPT_JSON and INCOMPATIBLE_VERSION explicitly", async () => {
    const manager = new ContinuityManager(noopLogger as any, tmpDir);
    expect((await manager.loadCheckpointWithDiagnostics("NOPE")).status).toBe("MISSING");

    await fs.writeFile(path.join(tmpDir, "BAD.json"), "{not-json", "utf8");
    expect((await manager.loadCheckpointWithDiagnostics("BAD")).status).toBe("CORRUPT_JSON");

    await fs.writeFile(
      path.join(tmpDir, "OLD.json"),
      JSON.stringify({
        schemaVersion: "9.9.9",
        taskId: "OLD",
        goal: "x",
        status: "PENDING",
        messages: [],
        operations: [],
        completedToolCalls: [],
        lastConfirmedCheckpoint: 0
      }),
      "utf8"
    );
    expect((await manager.loadCheckpointWithDiagnostics("OLD")).status).toBe("INCOMPATIBLE_VERSION");
  });

  it("migrates legacy unversioned checkpoints explicitly to 1.0.0", async () => {
    await fs.writeFile(
      path.join(tmpDir, "LEG.json"),
      JSON.stringify({
        taskId: "LEG",
        goal: "legacy goal",
        status: "IN_PROGRESS",
        messages: [],
        operations: [],
        completedToolCalls: [],
        lastConfirmedCheckpoint: 10
      }),
      "utf8"
    );
    const manager = new ContinuityManager(noopLogger as any, tmpDir);
    const result = await manager.loadCheckpointWithDiagnostics("LEG");
    expect(result.status).toBe("OK");
    expect(result.migrated).toBe(true);
    expect(result.state?.schemaVersion).toBe("1.0.0");
  });

  it("inspects modified files with SHA-256 and blocks path traversal", async () => {
    const filePath = path.join(tmpDir, "sample.txt");
    await fs.writeFile(filePath, "hello jinn", "utf8");

    const present = await inspectModifiedFile(tmpDir, "sample.txt");
    expect(present.status).toBe("PRESENT");
    expect(present.sizeBytes).toBe(10);
    expect(present.sha256).toHaveLength(64);

    const missing = await inspectModifiedFile(tmpDir, "does-not-exist.txt");
    expect(missing.status).toBe("MISSING");

    const escaped = await inspectModifiedFile(tmpDir, "../outside.txt");
    expect(escaped.status).toBe("INACCESSIBLE");
  });

  it("calculates deliverable progress deterministically and ignores VERIFIED without evidence", () => {
    const progress = calculateDeliverableProgress([
      { id: "d1", description: "req", weight: 20, status: "VERIFIED", acceptanceCriteria: ["c1"], evidence: ["doc.md"], updatedAt: 1 },
      { id: "d2", description: "impl", weight: 50, status: "VERIFIED", acceptanceCriteria: ["c2"], evidence: [], updatedAt: 1 },
      { id: "d3", description: "test", weight: 30, status: "IN_PROGRESS", acceptanceCriteria: ["c3"], evidence: [], updatedAt: 1 }
    ]);
    expect(progress).toBe(20);
  });
});
