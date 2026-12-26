import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventJournal } from "../src/orchestrator/eventJournal";
import { DevelopmentTimeline } from "../src/timeline/developmentTimeline";
import { ContinuityManager } from "../src/router/continuityManager";
import { AgentOrchestrator } from "../src/orchestrator/agentOrchestrator";
import { AgentRouter } from "../src/router/agentRouter";
import { ProviderRegistry } from "../src/providers/providerRegistry";
import { vi } from "vitest";

vi.mock("vscode", () => ({ workspace: {}, window: {} }));

const noopLogger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };

describe("JINN-SUPERVISOR-JOURNAL-003 — EventJournal & DevelopmentTimeline", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-journal-003-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("appends monotonic, unique, sanitized events and preserves valid lines on corruption", async () => {
    const journalPath = path.join(tmpDir, "events.jsonl");
    const journal = new EventJournal(journalPath, { syncWrites: true });

    const e1 = await journal.append({
      taskId: "T-10",
      eventType: "TASK_STARTED",
      payload: { apiKey: "sk-secret12345678901234567890", step: "init" }
    });
    const e2 = await journal.append({
      taskId: "T-10",
      eventType: "TOOL_CALL_PREPARED",
      operationId: "op-1",
      payload: { target: "a.ts" }
    });

    expect(e1.sequence).toBe(1);
    expect(e2.sequence).toBe(2);
    expect(e1.eventId).not.toBe(e2.eventId);
    expect(e1.payload?.apiKey).toBe("[REDACTED]");

    await fs.appendFile(journalPath, "{truncated_json\n", "utf8");

    const restarted = new EventJournal(journalPath);
    const read = await restarted.readAll();
    expect(read.events).toHaveLength(2);
    expect(read.corruptedLines).toHaveLength(1);
    expect(read.corruptedLines[0].reason).toBe("INVALID_JSON");
  });

  it("reconciles prepared, unknown (never auto-retried), completed with/without evidence", async () => {
    const journal = new EventJournal(path.join(tmpDir, "reconcile.jsonl"));

    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_PREPARED", operationId: "op-prep" });

    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_PREPARED", operationId: "op-unk" });
    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_STARTED", operationId: "op-unk" });

    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_PREPARED", operationId: "op-done" });
    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_COMPLETED", operationId: "op-done", evidenceRefs: ["sha256:abc"] });

    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_PREPARED", operationId: "op-noev" });
    await journal.append({ taskId: "T-20", eventType: "TOOL_CALL_COMPLETED", operationId: "op-noev" });

    const report = await journal.reconcileOperations("T-20");
    const byId = new Map(report.operations.map(o => [o.operationId, o]));

    expect(byId.get("op-prep")?.status).toBe("PREPARED_ONLY");
    expect(byId.get("op-prep")?.autoRetryAllowed).toBe(false);
    expect(byId.get("op-unk")?.status).toBe("UNKNOWN");
    expect(byId.get("op-unk")?.autoRetryAllowed).toBe(false);
    expect(byId.get("op-done")?.status).toBe("COMPLETED");
    expect(byId.get("op-noev")?.status).toBe("COMPLETED_WITHOUT_EVIDENCE");
    expect(report.requiresIntervention).toBe(true);
  });

  it("tracks CREATED, MODIFIED (via SHA-256), REMOVED, blocks traversal, and compares with checkpoint", async () => {
    const timeline = new DevelopmentTimeline(tmpDir);
    const filePath = path.join(tmpDir, "file.ts");
    await fs.writeFile(filePath, "export const a = 1;", "utf8");

    const d1 = await timeline.observeFile("file.ts", "T-30");
    expect(d1.kind).toBe("CREATED");

    const manager = new ContinuityManager(noopLogger as any, tmpDir);
    await manager.saveCheckpoint({
      taskId: "T-30",
      goal: "timeline check",
      status: "IN_PROGRESS",
      messages: [],
      operations: [],
      completedToolCalls: [],
      lastConfirmedCheckpoint: 0,
      modifiedFiles: [d1.current]
    });

    await fs.writeFile(filePath, "export const a = 2;", "utf8");
    const d2 = await timeline.observeFile("file.ts", "T-30");
    expect(d2.kind).toBe("MODIFIED");
    expect(d2.current.sha256).not.toBe(d1.current.sha256);

    const cpDiffs = await timeline.compareWithCheckpoint(manager.getCheckpoint()?.modifiedFiles);
    expect(cpDiffs[0].kind).toBe("MODIFIED");

    await fs.unlink(filePath);
    const d3 = await timeline.observeFile("file.ts", "T-30");
    expect(d3.kind).toBe("REMOVED");

    const escaped = await timeline.observeFile("../secret.txt", "T-30");
    expect(escaped.kind).toBe("INACCESSIBLE");
  });

  it("emits critical task events to an optional EventJournal without changing supervisor decisions", async () => {
    const journal = new EventJournal(path.join(tmpDir, "orchestrator.jsonl"));
    const registry = new ProviderRegistry();
    registry.register({
      id: "provider-hook",
      displayName: "Hook Provider",
      listModels: async () => [],
      checkHealth: async () => ({ available: true, checkedAt: Date.now() }),
      complete: async (req) => ({ content: "Verified with evidence", model: req.model })
    });
    const router = new AgentRouter(registry);
    const continuity = new ContinuityManager(noopLogger as any, undefined);
    const orchestrator = new AgentOrchestrator(
      router,
      noopLogger as any,
      undefined,
      undefined,
      continuity,
      undefined,
      undefined,
      journal
    );

    await orchestrator.startTask("T-HOOK", "Test journal hooks", "provider-hook", "model-hook");
    await new Promise(resolve => setTimeout(resolve, 20));

    const read = await journal.readAll();
    expect(read.events.some(e => e.eventType === "TASK_STARTED" && e.taskId === "T-HOOK")).toBe(true);
    expect(read.events.some(e => e.eventType === "TASK_COMPLETED" && e.taskId === "T-HOOK")).toBe(true);
  });
});
