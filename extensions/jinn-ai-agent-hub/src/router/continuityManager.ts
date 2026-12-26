import * as crypto from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import { AgentMessage } from "../providers/providerTypes";
import { Logger } from "../core/logger";
import { ToolOperation } from "../tools/toolTypes";
import { sanitizeAuditMeta, sanitizePath } from "../orchestrator/auditEvents";

export const CONTINUITY_SCHEMA_VERSION = "1.0.0";

export type DeliverableStatus = "PENDING" | "IN_PROGRESS" | "VERIFIED" | "BLOCKED" | "UNKNOWN";

export interface DeliverableItem {
  id: string;
  description: string;
  weight: number;
  status: DeliverableStatus;
  acceptanceCriteria: string[];
  evidence: string[];
  updatedAt: number;
}

export interface GitStateSnapshot {
  status: "KNOWN" | "UNKNOWN";
  branch?: string;
  commit?: string;
  hasStaged?: boolean;
  hasUnstaged?: boolean;
  hasUntracked?: boolean;
  capturedAt: number;
}

export interface ModifiedFileRecord {
  path: string;
  status: "PRESENT" | "MISSING" | "INACCESSIBLE";
  mtimeMs?: number;
  sizeBytes?: number;
  sha256?: string;
  checkedAt: number;
}

export interface CanonicalTaskState {
  schemaVersion?: string;
  taskId: string;
  goal: string;
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "INTERRUPTED" | "RECONCILED" | "BLOCKED" | "FAILED";
  messages: AgentMessage[];
  operations: ToolOperation[];
  completedToolCalls: string[];
  lastConfirmedCheckpoint: number;
  providerId?: string;
  gitState?: GitStateSnapshot;
  modifiedFiles?: ModifiedFileRecord[];
  deliverables?: DeliverableItem[];
  metadata?: Record<string, unknown>;
}

export interface CheckpointLoadResult {
  status: "OK" | "MISSING" | "CORRUPT_JSON" | "INCOMPATIBLE_VERSION" | "INVALID_STRUCTURE" | "PERMISSION_ERROR";
  state?: CanonicalTaskState;
  migrated?: boolean;
  orphanTempFiles: string[];
  error?: string;
}

export function createUnknownGitState(now = Date.now()): GitStateSnapshot {
  return { status: "UNKNOWN", capturedAt: now };
}

export function calculateDeliverableProgress(deliverables?: DeliverableItem[]): number {
  if (!deliverables || deliverables.length === 0) return 0;
  let totalWeight = 0;
  let verifiedWeight = 0;
  for (const d of deliverables) {
    if (!Number.isFinite(d.weight) || d.weight <= 0) continue;
    totalWeight += d.weight;
    if (d.status === "VERIFIED" && Array.isArray(d.evidence) && d.evidence.length > 0) {
      verifiedWeight += d.weight;
    }
  }
  if (totalWeight <= 0) return 0;
  return Math.round((verifiedWeight / totalWeight) * 10000) / 100;
}

export async function inspectModifiedFile(
  workspaceRoot: string,
  relativePath: string,
  now = Date.now()
): Promise<ModifiedFileRecord> {
  const normalized = sanitizePath(relativePath) ?? relativePath;
  const resolvedRoot = path.resolve(workspaceRoot);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  if (!resolvedTarget.startsWith(resolvedRoot + path.sep) && resolvedTarget !== resolvedRoot) {
    return { path: normalized, status: "INACCESSIBLE", checkedAt: now };
  }
  try {
    const stat = await fs.lstat(resolvedTarget);
    if (stat.isSymbolicLink()) {
      const realTarget = await fs.realpath(resolvedTarget);
      if (!realTarget.startsWith(resolvedRoot + path.sep) && realTarget !== resolvedRoot) {
        return { path: normalized, status: "INACCESSIBLE", checkedAt: now };
      }
    }
    const data = await fs.readFile(resolvedTarget);
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    return {
      path: normalized,
      status: "PRESENT",
      mtimeMs: stat.mtimeMs,
      sizeBytes: stat.size,
      sha256,
      checkedAt: now
    };
  } catch (error: any) {
    if (error?.code === "ENOENT") {
      return { path: normalized, status: "MISSING", checkedAt: now };
    }
    return { path: normalized, status: "INACCESSIBLE", checkedAt: now };
  }
}

export function validateCanonicalTaskState(raw: unknown): {
  valid: boolean;
  migrated: boolean;
  incompatibleVersion?: boolean;
  state?: CanonicalTaskState;
  error?: string;
} {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, migrated: false, error: "Checkpoint root must be a JSON object." };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.taskId !== "string" || typeof obj.goal !== "string" || typeof obj.status !== "string") {
    return { valid: false, migrated: false, error: "Missing required checkpoint fields (taskId, goal, status)." };
  }
  if (!Array.isArray(obj.messages) || !Array.isArray(obj.operations) || !Array.isArray(obj.completedToolCalls)) {
    return { valid: false, migrated: false, error: "Checkpoint arrays (messages, operations, completedToolCalls) are invalid." };
  }
  let migrated = false;
  if (obj.schemaVersion === undefined) {
    migrated = true;
  } else if (obj.schemaVersion !== CONTINUITY_SCHEMA_VERSION) {
    return {
      valid: false,
      migrated: false,
      incompatibleVersion: true,
      error: `Incompatible schemaVersion: expected ${CONTINUITY_SCHEMA_VERSION}, got ${String(obj.schemaVersion)}`
    };
  }
  const state: CanonicalTaskState = {
    ...(obj as unknown as CanonicalTaskState),
    schemaVersion: CONTINUITY_SCHEMA_VERSION,
    metadata: sanitizeAuditMeta(obj.metadata as Record<string, unknown> | undefined)
  };
  return { valid: true, migrated, state };
}

export class ContinuityManager {
  private canonicalState?: CanonicalTaskState;

  constructor(private readonly logger: Logger, private readonly storageDirectory?: string) {}

  async saveCheckpoint(state: CanonicalTaskState): Promise<void> {
    this.canonicalState = {
      ...state,
      schemaVersion: CONTINUITY_SCHEMA_VERSION,
      operations: [...state.operations],
      completedToolCalls: [...state.completedToolCalls],
      modifiedFiles: state.modifiedFiles ? [...state.modifiedFiles] : undefined,
      deliverables: state.deliverables ? state.deliverables.map(d => ({ ...d, acceptanceCriteria: [...d.acceptanceCriteria], evidence: [...d.evidence] })) : undefined,
      metadata: sanitizeAuditMeta(state.metadata),
      lastConfirmedCheckpoint: Date.now()
    };
    await this.persist();
    this.logger.info(`Continuity checkpoint saved for task ${state.taskId} at status ${state.status}`);
  }

  getCheckpoint(): CanonicalTaskState | undefined { return this.canonicalState ? structuredClone(this.canonicalState) : undefined; }

  async findOrphanTempFiles(taskId?: string): Promise<string[]> {
    if (!this.storageDirectory) return [];
    try {
      const entries = await fs.readdir(this.storageDirectory);
      const prefix = taskId ? `${taskId}.json.tmp.` : "";
      return entries.filter(name => (prefix ? name.startsWith(prefix) : name.includes(".json.tmp.")));
    } catch {
      return [];
    }
  }

  async loadCheckpointWithDiagnostics(taskId: string): Promise<CheckpointLoadResult> {
    const orphanTempFiles = await this.findOrphanTempFiles(taskId);
    if (!this.storageDirectory) {
      const current = this.getCheckpoint();
      return current
        ? { status: "OK", state: current, migrated: false, orphanTempFiles }
        : { status: "MISSING", orphanTempFiles };
    }
    let content: string;
    try {
      content = await fs.readFile(this.filePath(taskId), "utf8");
    } catch (error: any) {
      if (error?.code === "ENOENT") return { status: "MISSING", orphanTempFiles };
      if (error?.code === "EACCES" || error?.code === "EPERM") {
        return { status: "PERMISSION_ERROR", orphanTempFiles, error: error.message };
      }
      throw error;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (error: any) {
      return { status: "CORRUPT_JSON", orphanTempFiles, error: error?.message ?? "Invalid JSON" };
    }
    const validation = validateCanonicalTaskState(parsed);
    if (!validation.valid || !validation.state) {
      return {
        status: validation.incompatibleVersion ? "INCOMPATIBLE_VERSION" : "INVALID_STRUCTURE",
        orphanTempFiles,
        error: validation.error
      };
    }
    this.canonicalState = validation.state;
    return { status: "OK", state: this.getCheckpoint(), migrated: validation.migrated, orphanTempFiles };
  }

  async loadCheckpoint(taskId: string): Promise<CanonicalTaskState | undefined> {
    const result = await this.loadCheckpointWithDiagnostics(taskId);
    if (result.status === "MISSING") return undefined;
    if (result.status !== "OK") {
      throw new Error(`Failed to load checkpoint (${result.status}): ${result.error ?? "unknown error"}`);
    }
    return result.state;
  }

  async registerOperation(operation: ToolOperation): Promise<ToolOperation> {
    if (!this.canonicalState) throw new Error("No active continuity checkpoint.");
    const existing = this.canonicalState.operations.find(item => item.idempotencyKey === operation.idempotencyKey);
    if (existing) return structuredClone(existing);
    this.canonicalState.operations.push(operation);
    await this.saveCheckpoint(this.canonicalState);
    return structuredClone(operation);
  }

  async updateOperation(operationId: string, status: ToolOperation["status"], result?: string): Promise<ToolOperation> {
    if (!this.canonicalState) throw new Error("No active continuity checkpoint.");
    const operation = this.canonicalState.operations.find(item => item.operationId === operationId);
    if (!operation) throw new Error(`Unknown operation: ${operationId}`);
    operation.status = status;
    operation.result = result;
    if (status === "COMPLETED" && !this.canonicalState.completedToolCalls.includes(operation.toolCallId)) this.canonicalState.completedToolCalls.push(operation.toolCallId);
    await this.saveCheckpoint(this.canonicalState);
    return structuredClone(operation);
  }

  async reconcileAndTransfer(newProviderId: string): Promise<CanonicalTaskState> {
    if (!this.canonicalState) throw new Error("No active continuity checkpoint to reconcile.");
    for (const operation of this.canonicalState.operations) {
      if (operation.status === "IN_PROGRESS") operation.status = "UNKNOWN";
    }
    this.canonicalState.providerId = newProviderId;
    this.canonicalState.status = "RECONCILED";
    await this.saveCheckpoint(this.canonicalState);
    this.logger.info(`Reconciled task ${this.canonicalState.taskId} for provider ${newProviderId}`);
    return this.getCheckpoint()!;
  }

  private filePath(taskId: string): string { return path.join(this.storageDirectory!, `${taskId}.json`); }
  private async persist(): Promise<void> {
    if (!this.storageDirectory || !this.canonicalState) return;
    await fs.mkdir(this.storageDirectory, { recursive: true });
    const targetPath = this.filePath(this.canonicalState.taskId);
    const tmpPath = `${targetPath}.tmp.${process.pid}.${Date.now()}`;
    const payload = JSON.stringify(this.canonicalState, null, 2);
    try {
      await fs.writeFile(tmpPath, payload, "utf8");
      await fs.rename(tmpPath, targetPath);
    } catch (error) {
      await fs.unlink(tmpPath).catch(() => undefined);
      throw error;
    }
  }
}