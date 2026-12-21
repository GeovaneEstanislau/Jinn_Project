import * as crypto from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import { sanitizeAuditMeta } from "./auditEvents";

export const EVENT_JOURNAL_SCHEMA_VERSION = "1.0.0";

export type JournalEventType =
  | "TASK_STARTED"
  | "TASK_UPDATED"
  | "TOOL_CALL_PREPARED"
  | "TOOL_CALL_STARTED"
  | "TOOL_CALL_COMPLETED"
  | "TOOL_CALL_FAILED"
  | "TOOL_CALL_UNKNOWN"
  | "CHECKPOINT_CREATED"
  | "EVIDENCE_CAPTURED"
  | "PROVIDER_HANDOFF"
  | "TASK_INTERRUPTED"
  | "TASK_RESUMED"
  | "TASK_COMPLETED";

export interface JournalEvent {
  schemaVersion: string;
  eventId: string;
  sequence: number;
  taskId: string;
  timestamp: number;
  eventType: JournalEventType;
  operationId?: string;
  providerId?: string;
  payload?: Record<string, unknown>;
  result?: unknown;
  evidenceRefs?: string[];
}

export interface JournalReadResult {
  events: JournalEvent[];
  corruptedLines: Array<{ lineNumber: number; reason: string }>;
  duplicateIds: string[];
  duplicateSequences: number[];
  outOfOrderSequences: number[];
}

export type ReconciledOperationStatus =
  | "PREPARED_ONLY"
  | "UNKNOWN"
  | "COMPLETED_WITHOUT_EVIDENCE"
  | "COMPLETED"
  | "FAILED";

export interface ReconciledOperation {
  operationId: string;
  status: ReconciledOperationStatus;
  autoRetryAllowed: boolean;
  lastEventType: JournalEventType;
  evidenceRefs: string[];
}

export interface JournalReconciliationReport {
  taskId: string;
  lastValidSequence: number;
  operations: ReconciledOperation[];
  pendingOperations: string[];
  unknownOperations: string[];
  requiresIntervention: boolean;
}

export class EventJournal {
  private nextSequence = 1;
  private initialized = false;

  constructor(
    private readonly journalPath: string,
    private readonly options: { syncWrites?: boolean } = { syncWrites: true }
  ) {}

  private async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    const read = await this.readAll();
    const maxSeq = read.events.reduce((max, evt) => (evt.sequence > max ? evt.sequence : max), 0);
    this.nextSequence = maxSeq + 1;
    this.initialized = true;
  }

  async append(input: Omit<JournalEvent, "schemaVersion" | "eventId" | "sequence" | "timestamp"> & { timestamp?: number }): Promise<JournalEvent> {
    await this.ensureInitialized();
    const event: JournalEvent = {
      schemaVersion: EVENT_JOURNAL_SCHEMA_VERSION,
      eventId: `evt_${crypto.randomUUID()}`,
      sequence: this.nextSequence,
      taskId: input.taskId,
      timestamp: input.timestamp ?? Date.now(),
      eventType: input.eventType,
      operationId: input.operationId,
      providerId: input.providerId,
      payload: sanitizeAuditMeta(input.payload),
      result: typeof input.result === "string" ? input.result : input.result,
      evidenceRefs: input.evidenceRefs ? [...input.evidenceRefs] : undefined
    };

    await fs.mkdir(path.dirname(this.journalPath), { recursive: true });
    const line = `${JSON.stringify(event)}\n`;
    const handle = await fs.open(this.journalPath, "a");
    try {
      await handle.write(line, null, "utf8");
      if (this.options.syncWrites) {
        await handle.sync();
      }
    } finally {
      await handle.close();
    }
    this.nextSequence += 1;
    return event;
  }

  async readAll(): Promise<JournalReadResult> {
    const events: JournalEvent[] = [];
    const corruptedLines: Array<{ lineNumber: number; reason: string }> = [];
    const duplicateIds: string[] = [];
    const duplicateSequences: number[] = [];
    const outOfOrderSequences: number[] = [];

    let raw: string;
    try {
      raw = await fs.readFile(this.journalPath, "utf8");
    } catch (error: any) {
      if (error?.code === "ENOENT") {
        return { events, corruptedLines, duplicateIds, duplicateSequences, outOfOrderSequences };
      }
      throw error;
    }

    const seenIds = new Set<string>();
    const seenSeq = new Set<number>();
    let prevSeq = 0;

    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const trimmed = lines[i].trim();
      if (!trimmed) continue;
      let parsed: any;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        corruptedLines.push({ lineNumber: i + 1, reason: "INVALID_JSON" });
        continue;
      }
      if (
        !parsed ||
        typeof parsed !== "object" ||
        typeof parsed.eventId !== "string" ||
        typeof parsed.sequence !== "number" ||
        typeof parsed.taskId !== "string" ||
        typeof parsed.eventType !== "string"
      ) {
        corruptedLines.push({ lineNumber: i + 1, reason: "INCOMPLETE_EVENT" });
        continue;
      }
      if (seenIds.has(parsed.eventId)) duplicateIds.push(parsed.eventId);
      if (seenSeq.has(parsed.sequence)) duplicateSequences.push(parsed.sequence);
      if (parsed.sequence <= prevSeq) outOfOrderSequences.push(parsed.sequence);
      seenIds.add(parsed.eventId);
      seenSeq.add(parsed.sequence);
      prevSeq = Math.max(prevSeq, parsed.sequence);
      events.push(parsed as JournalEvent);
    }

    return { events, corruptedLines, duplicateIds, duplicateSequences, outOfOrderSequences };
  }

  async reconcileOperations(taskId: string): Promise<JournalReconciliationReport> {
    const read = await this.readAll();
    const taskEvents = read.events.filter(e => e.taskId === taskId);
    const byOp = new Map<string, JournalEvent[]>();
    for (const evt of taskEvents) {
      if (!evt.operationId) continue;
      const list = byOp.get(evt.operationId) ?? [];
      list.push(evt);
      byOp.set(evt.operationId, list);
    }

    const operations: ReconciledOperation[] = [];
    const pendingOperations: string[] = [];
    const unknownOperations: string[] = [];

    for (const [operationId, list] of byOp.entries()) {
      const types = new Set(list.map(e => e.eventType));
      const evidenceRefs = list.flatMap(e => e.evidenceRefs ?? []);
      const lastEventType = list[list.length - 1].eventType;
      let status: ReconciledOperationStatus;
      let autoRetryAllowed = false;

      if (types.has("TOOL_CALL_COMPLETED")) {
        status = evidenceRefs.length > 0 || types.has("EVIDENCE_CAPTURED")
          ? "COMPLETED"
          : "COMPLETED_WITHOUT_EVIDENCE";
      } else if (types.has("TOOL_CALL_FAILED")) {
        status = "FAILED";
      } else if (types.has("TOOL_CALL_STARTED") || types.has("TOOL_CALL_UNKNOWN")) {
        status = "UNKNOWN";
        unknownOperations.push(operationId);
        autoRetryAllowed = false;
      } else {
        status = "PREPARED_ONLY";
        pendingOperations.push(operationId);
        autoRetryAllowed = false;
      }

      operations.push({ operationId, status, autoRetryAllowed, lastEventType, evidenceRefs });
    }

    const lastValidSequence = taskEvents.reduce((m, e) => (e.sequence > m ? e.sequence : m), 0);
    return {
      taskId,
      lastValidSequence,
      operations,
      pendingOperations,
      unknownOperations,
      requiresIntervention: unknownOperations.length > 0 || read.corruptedLines.length > 0
    };
  }
}
