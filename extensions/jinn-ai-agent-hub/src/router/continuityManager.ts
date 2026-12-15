import * as fs from "fs/promises";
import * as path from "path";
import { AgentMessage } from "../providers/providerTypes";
import { Logger } from "../core/logger";
import { ToolOperation } from "../tools/toolTypes";

export interface CanonicalTaskState {
  taskId: string;
  goal: string;
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED" | "INTERRUPTED" | "RECONCILED" | "BLOCKED" | "FAILED";
  messages: AgentMessage[];
  operations: ToolOperation[];
  completedToolCalls: string[];
  lastConfirmedCheckpoint: number;
  providerId?: string;
}

export class ContinuityManager {
  private canonicalState?: CanonicalTaskState;

  constructor(private readonly logger: Logger, private readonly storageDirectory?: string) {}

  async saveCheckpoint(state: CanonicalTaskState): Promise<void> {
    this.canonicalState = { ...state, operations: [...state.operations], completedToolCalls: [...state.completedToolCalls], lastConfirmedCheckpoint: Date.now() };
    await this.persist();
    this.logger.info(`Continuity checkpoint saved for task ${state.taskId} at status ${state.status}`);
  }

  getCheckpoint(): CanonicalTaskState | undefined { return this.canonicalState ? structuredClone(this.canonicalState) : undefined; }

  async loadCheckpoint(taskId: string): Promise<CanonicalTaskState | undefined> {
    if (!this.storageDirectory) return this.getCheckpoint();
    try {
      const content = await fs.readFile(this.filePath(taskId), "utf8");
      this.canonicalState = JSON.parse(content) as CanonicalTaskState;
      return this.getCheckpoint();
    } catch (error: any) {
      if (error?.code === "ENOENT") return undefined;
      throw error;
    }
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
    await fs.writeFile(this.filePath(this.canonicalState.taskId), JSON.stringify(this.canonicalState, null, 2), "utf8");
  }
}