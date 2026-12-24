import { createHash, randomUUID } from "crypto";
import { PendingApproval } from "../core/risk";
import { Logger } from "../core/logger";
import { AgentMessage, AgentResponse, ToolCall } from "../providers/providerTypes";
import { AgentRouter } from "../router/agentRouter";
import { RoutingMode } from "../router/routingMode";
import { CanonicalTaskState, ContinuityManager } from "../router/continuityManager";
import { TerminalExecutor } from "../tools/terminalExecutor";
import { JinnToolName, ToolOperation } from "../tools/toolTypes";
import { WorkspaceService, WritePreview } from "../workspace/workspaceService";
import { highlightLiveEdit } from "../workspace/editorTracker";
import { buildJinnSystemPrompt } from "./systemPrompt";
import { TaskLedger, pruneHistorySafe } from "./taskLedger";
import { AuditEvent, AuditEventKind, sanitizeAuditMeta, sanitizePath } from "./auditEvents";
import { ContextEngine } from "./contextEngine";
import { LocalSupervisor, SupervisorResult } from "./localSupervisor";
import { EventJournal, JournalEventType } from "./eventJournal";
import {
  buildRecoveryPrompt,
  parseAndValidateRecoveryDecision,
  RECOVERY_FAILURE_THRESHOLD,
  RECOVERY_MAX_OUTPUT_TOKENS
} from "./recoveryStep";


export type AgentState = "IDLE" | "PLANNING" | "INVESTIGATING" | "EXECUTING" | "WAITING_FOR_APPROVAL" | "WAITING_FOR_USER" | "VALIDATING" | "COMPLETED" | "BLOCKED" | "FAILED" | "CANCELLED";

export interface OrchestratorTask {
  id: string;
  goal: string;
  state: AgentState;
  messages: AgentMessage[];
  evidences: string[];
  pendingApproval?: PendingApproval;
  supervisorResult?: SupervisorResult;
  lastError?: string;
  handoffNotice?: string;
  startedAt?: number;
  activeProviderId?: string;
  activeModelId?: string;
  routingMode?: RoutingMode;
  streamingText?: string;
  recoveryAttempted?: boolean;
}
interface ActiveRun { providerId: string; model: string; fallbackProviderIds: string[]; turnsUsed: number; routingMode?: RoutingMode; }

export class AgentOrchestrator {
  private state: AgentState = "IDLE";
  private currentTask?: OrchestratorTask;
  private writePreviews = new Map<string, WritePreview>();
  private readonly listeners = new Set<() => void>();
  private activeRun?: ActiveRun;
  private readonly maxTurns = 12;
  private duplicateOpStreak = 0;
  private lastDuplicateKey?: string;
  private hasAppliedWrite = false;
  private sessionApproved = false;
  private abortController?: AbortController;
  private totalDuplicateOps = 0;
  private emptySearchCount = 0;
  private readCache = new Map<string, { hash: string; content: string }>();
  private listSearchCache = new Map<string, string>();
  private replaceFailureByPath = new Map<string, number>();
  private recoveryAttempted = false;
  private recoveryInFlight = false;
  private redundantReadCount = new Map<string, number>();
  private progressHashes: string[] = [];
  private lastTracePath?: string;
  private opResultCache = new Map<string, { turn: number; output: string }>();
  private repeatedOpCount = new Map<string, number>();
  private triedSearchTerms: string[] = [];
  private noProgressTurns = 0;
  private partialFindings: string[] = [];
  private attemptedOpsSummary: string[] = [];
  private readFailureByPath = new Map<string, { count: number; lastErrorCode: string; lastMessage: string; scopeRoot: string; candidates?: string[] }>();
  private taskLedger?: TaskLedger;
  private readonly auditListeners = new Set<(event: AuditEvent) => void>();

  onAudit(listener: (event: AuditEvent) => void): { dispose(): void } {
    this.auditListeners.add(listener);
    return { dispose: () => this.auditListeners.delete(listener) };
  }

  private emitAudit(kind: AuditEventKind, summary: string, targetPath?: string, meta?: Record<string, unknown>): void {
    const event: AuditEvent = {
      timestamp: Date.now(),
      taskId: this.currentTask?.id ?? "unknown",
      turn: this.activeRun?.turnsUsed ?? 0,
      kind,
      summary,
      targetPath: sanitizePath(targetPath),
      meta: sanitizeAuditMeta(meta)
    };
    for (const l of this.auditListeners) {
      try { l(event); } catch {}
    }
    this.appendJournalEvent(kind, summary, targetPath, event.meta);
  }

  private appendJournalEvent(
    kind: AuditEventKind,
    summary: string,
    targetPath?: string,
    meta?: Record<string, unknown>,
    operationId?: string
  ): void {
    if (!this.eventJournal) return;
    const mapping: Partial<Record<AuditEventKind, JournalEventType>> = {
      task_started: "TASK_STARTED",
      tool_started: "TOOL_CALL_STARTED",
      circuit_breaker: "TOOL_CALL_UNKNOWN",
      task_finished: "TASK_COMPLETED"
    };
    const eventType = mapping[kind];
    if (!eventType) return;
    void this.eventJournal.append({
      taskId: this.currentTask?.id ?? "unknown",
      eventType,
      operationId,
      providerId: this.activeRun?.providerId,
      payload: sanitizeAuditMeta({
        summary,
        ...(targetPath ? { targetPath: sanitizePath(targetPath) } : {}),
        ...(meta ?? {})
      }),
      evidenceRefs: targetPath ? [sanitizePath(targetPath)!] : undefined
    }).catch(error => {
      this.logger.error(`EventJournal append failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  private appendOperationJournal(
    eventType: "TOOL_CALL_PREPARED" | "TOOL_CALL_STARTED" | "TOOL_CALL_COMPLETED" | "TOOL_CALL_FAILED",
    operation: ToolOperation,
    result?: string
  ): void {
    if (!this.eventJournal) return;
    const evidenceRefs = result?.trim() ? [sanitizePath(operation.arguments.path ? String(operation.arguments.path) : result.slice(0, 80))] : undefined;
    void this.eventJournal.append({
      taskId: this.currentTask?.id ?? "unknown",
      eventType,
      operationId: operation.operationId,
      providerId: this.activeRun?.providerId,
      payload: sanitizeAuditMeta({
        name: operation.name,
        summary: operation.summary,
        status: operation.status
      }),
      evidenceRefs: evidenceRefs?.filter((ref): ref is string => Boolean(ref))
    }).catch(error => {
      this.logger.error(`EventJournal append failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  constructor(
    private readonly router: AgentRouter,
    private readonly logger: Logger,
    private readonly workspace?: WorkspaceService,
    private readonly terminal?: TerminalExecutor,
    private readonly continuity?: ContinuityManager,
    private readonly traceDirectory?: string,
    private readonly localSupervisor: LocalSupervisor = new LocalSupervisor(),
    private readonly eventJournal?: EventJournal
  ) {}

  getLastTracePath(): string | undefined { return this.lastTracePath; }
  getState(): AgentState { return this.state; }
  getCurrentTask(): OrchestratorTask | undefined { return this.currentTask ? structuredClone(this.currentTask) : undefined; }
  async evaluateSupervisorHandoff(options: {
    reconciliationTaskId?: string;
    structuredConflicts?: readonly string[];
  } = {}): Promise<SupervisorResult | undefined> {
    if (!this.continuity) return undefined;
    const checkpoint = this.continuity.getCheckpoint();
    if (!checkpoint) return undefined;
    const briefing = new ContextEngine().buildHandoffBriefing({
      checkpoint,
      budget: { maxTokens: 4000, reserveForResponse: 500, systemTokens: 300 }
    });
    const supervisorInput = {
      taskId: checkpoint.taskId,
      briefing,
      reconciliationTaskId: options.reconciliationTaskId,
      structuredConflicts: options.structuredConflicts,
      ...(checkpoint.deliverables !== undefined ? { deliverables: checkpoint.deliverables } : {})
    };
    const result = await this.localSupervisor.supervise(supervisorInput);
    if (this.currentTask) {
      this.currentTask.supervisorResult = result;
      this.notify();
    }
    return structuredClone(result);
  }
  onDidChange(listener: () => void): { dispose(): void } { this.listeners.add(listener); return { dispose: () => this.listeners.delete(listener) }; }
  getPendingWritePreview(): WritePreview | undefined {
    const operationId = this.currentTask?.pendingApproval?.operationId;
    const preview = operationId ? this.writePreviews.get(operationId) : undefined;
    return preview ? structuredClone(preview) : undefined;
  }
  cancelTask(): void {
    if (!this.currentTask) return;
    this.abortController?.abort(new Error("Task cancelled by user."));
    this.state = "CANCELLED";
    this.currentTask.state = this.state;
    this.currentTask.pendingApproval = undefined;
    this.activeRun = undefined;
    if (this.eventJournal) {
      void this.eventJournal.append({
        taskId: this.currentTask.id,
        eventType: "TASK_INTERRUPTED",
        payload: sanitizeAuditMeta({ reason: "Task cancelled by user." })
      }).catch(error => {
        this.logger.error(`EventJournal append failed: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    this.notify();
  }

  async startTask(taskId: string, goal: string, providerId: string, model: string, fallbackProviderIds: string[] = [], routingMode?: RoutingMode): Promise<AgentResponse> {
    this.state = "PLANNING";
    this.activeRun = { providerId, model, fallbackProviderIds, turnsUsed: 0, routingMode };
    this.duplicateOpStreak = 0;
    this.lastDuplicateKey = undefined;
    this.hasAppliedWrite = false;
    this.sessionApproved = false;
    this.abortController = new AbortController();
    this.totalDuplicateOps = 0;
    this.emptySearchCount = 0;
    this.readCache.clear();
    this.listSearchCache.clear();
    this.replaceFailureByPath.clear();
    this.recoveryAttempted = false;
    this.recoveryInFlight = false;
    this.redundantReadCount.clear();
    this.progressHashes = [];
    this.opResultCache.clear();
    this.repeatedOpCount.clear();
    this.triedSearchTerms = [];
    this.noProgressTurns = 0;
    this.partialFindings = [];
    this.attemptedOpsSummary = [];
    this.readFailureByPath.clear();
    this.taskLedger = new TaskLedger(goal);
    const workspaceHint = this.workspace ? "Use workspace-relative paths and inspect only the files needed for this task." : undefined;
    this.currentTask = {
      id: taskId,
      goal,
      state: this.state,
      messages: [{ role: "system", content: buildJinnSystemPrompt({ goal, workspaceHint, completedEvidenceCount: 0 }) }, { role: "user", content: `Goal: ${goal}` }],
      evidences: [],
      startedAt: Date.now(),
      activeProviderId: providerId,
      activeModelId: model,
      routingMode
    };
    this.emitAudit("task_started", `Started task: ${goal}`, undefined, { providerId, model });
    await this.saveCanonical(providerId, "IN_PROGRESS");
    return this.continueRun();
  }

  async sendUserMessage(message: string, providerId?: string, model?: string, fallbackProviderIds?: string[], routingMode?: RoutingMode): Promise<AgentResponse> {
    const trimmed = message.trim();
    if (!trimmed) throw new Error("Message must not be empty.");
    if (!this.currentTask) {
      if (!providerId || !model) throw new Error("Select a provider and model before starting a conversation.");
      return this.startTask(`task-${randomUUID()}`, trimmed, providerId, model, fallbackProviderIds ?? [], routingMode);
    }
    if (["PLANNING", "INVESTIGATING", "EXECUTING", "VALIDATING"].includes(this.state)) {
      throw new Error("Aguarde a resposta atual ou clique em Cancelar antes de enviar outra mensagem.");
    }
    const previousProviderId = this.activeRun?.providerId ?? this.currentTask.activeProviderId;
    const nextProvider = providerId ?? previousProviderId;
    const nextModel = model ?? this.activeRun?.model ?? this.currentTask.activeModelId;
    if (!nextProvider || !nextModel) {
      throw new Error("Select a provider and model before continuing the conversation.");
    }
    if (previousProviderId && previousProviderId !== nextProvider) {
      const completedOps = this.continuity?.getCheckpoint()?.operations
        .filter(op => op.status === "COMPLETED")
        .map(op => `${op.name}: ${op.summary.split("\n")[0]}`) ?? [];
      const cachedFiles = [...new Set(
        [...this.readCache.keys()].map(k => k.split(":")[0]).filter(Boolean)
      )];
      const handoffNote = [
        `[AGENT HANDOFF] Continuing task from provider "${previousProviderId}" on "${nextProvider}".`,
        `Original goal: ${this.currentTask.goal}`,
        completedOps.length
          ? `Already completed operations (DO NOT repeat): ${completedOps.join("; ")}`
          : "No write/command operations recorded as completed yet.",
        cachedFiles.length
          ? `Files already read (re-read only if modified or missing from context): ${cachedFiles.slice(0, 20).join(", ")}`
          : "No files cached yet.",
        `Continue from where the previous agent stopped.`
      ].join("\n");
      this.currentTask.messages.push({ role: "system", content: handoffNote });
      this.currentTask.handoffNotice = `Tarefa continuada em ${nextProvider} (anterior: ${previousProviderId})`;
      this.currentTask.evidences.push(`Provider handoff on follow-up: ${previousProviderId} -> ${nextProvider}`);
    }
    this.activeRun = {
      providerId: nextProvider,
      model: nextModel,
      fallbackProviderIds: fallbackProviderIds ?? this.activeRun?.fallbackProviderIds ?? [],
      turnsUsed: 0,
      routingMode: routingMode ?? this.activeRun?.routingMode ?? this.currentTask.routingMode
    };
    this.abortController = new AbortController();
    this.currentTask.lastError = undefined;
    this.currentTask.startedAt = Date.now();
    this.currentTask.messages.push({ role: "user", content: trimmed });
    this.state = "INVESTIGATING";
    this.currentTask.state = this.state;
    this.notify();
    await this.saveCanonical(nextProvider, "IN_PROGRESS");
    return this.continueRun();
  }

  resetTask(): void {
    this.abortController?.abort(new Error("New task started by user."));
    this.currentTask = undefined;
    this.activeRun = undefined;
    this.state = "IDLE";
    this.readCache.clear();
    this.listSearchCache.clear();
    this.writePreviews.clear();
    this.hasAppliedWrite = false;
    this.sessionApproved = false;
    this.notify();
  }

  exportTaskSnapshot(): OrchestratorTask | undefined {
    return this.currentTask ? structuredClone(this.currentTask) : undefined;
  }

  restoreTaskSnapshot(snapshot: OrchestratorTask | undefined): void {
    if (!snapshot) return;
    this.currentTask = structuredClone(snapshot);
    this.recoveryAttempted = snapshot.recoveryAttempted ?? false;
    this.recoveryInFlight = false;
    this.state = snapshot.state === "INVESTIGATING" || snapshot.state === "EXECUTING" || snapshot.state === "PLANNING"
      ? "WAITING_FOR_USER"
      : snapshot.state;
    this.currentTask.state = this.state;
    this.activeRun = snapshot.activeProviderId && snapshot.activeModelId
      ? { providerId: snapshot.activeProviderId, model: snapshot.activeModelId, fallbackProviderIds: [], turnsUsed: 0, routingMode: snapshot.routingMode }
      : undefined;
    this.notify();
  }

  private async continueRun(): Promise<AgentResponse> {
    if (!this.currentTask || !this.activeRun) throw new Error("No resumable task is active.");
    this.state = "INVESTIGATING"; this.currentTask.state = this.state;
    let response: AgentResponse = { content: "", model: this.activeRun.model };
    while (this.activeRun.turnsUsed < this.maxTurns) {
      if (this.abortController?.signal.aborted) {
        if ((this.state as string) !== "FAILED") {
          this.state = "CANCELLED";
          this.currentTask.state = this.state;
        }
        this.notify();
        return response;
      }
      this.currentTask.activeProviderId = this.activeRun.providerId;
      this.currentTask.activeModelId = this.activeRun.model;
      this.currentTask.streamingText = "";
      this.notify();
      try {
        const turnsLeft = Math.max(0, this.maxTurns - this.activeRun.turnsUsed);
        const phase = turnsLeft <= 2 ? "encerrar" : this.activeRun.turnsUsed >= Math.floor(this.maxTurns / 2) ? "agir" : "explorar";
        const baseMessages = [...this.currentTask.messages];
        if (this.taskLedger) {
          baseMessages.splice(2, 0, { role: "system", content: this.taskLedger.render(turnsLeft, phase) });
        }
        const { messages: prunedMessages } = pruneHistorySafe(baseMessages, 128000);
        response = await this.router.complete(
          this.activeRun.providerId,
          { model: this.activeRun.model, messages: prunedMessages, tools: this.toolDefinitions() },
          this.abortController?.signal,
          this.activeRun.fallbackProviderIds,
          chunk => {
            if (!this.currentTask || this.abortController?.signal.aborted) return;
            this.currentTask.streamingText = `${this.currentTask.streamingText ?? ""}${chunk}`;
            this.notify();
          },
          this.activeRun.routingMode ?? this.currentTask.routingMode ?? "automatic"
        );
        this.currentTask.streamingText = undefined;
      } catch (error) {
        if (this.abortController?.signal.aborted) {
          if ((this.state as string) !== "FAILED") {
            this.state = "CANCELLED";
            this.currentTask.state = this.state;
          }
          this.notify();
          return response;
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.state = "FAILED";
        this.currentTask.state = this.state;
        this.currentTask.lastError = errorMessage;
        this.currentTask.evidences.push(`Error: ${errorMessage}`);
        this.emitAudit("task_finished", `Task failed: ${errorMessage}`, undefined, { providerId: this.activeRun.providerId, model: this.activeRun.model });
        this.notify();
        throw error;
      }
      this.activeRun.turnsUsed += 1;
      if (response.quotaHandoff?.toProviderId && response.quotaHandoff.toProviderId !== this.activeRun.providerId) {
        const handoff = response.quotaHandoff;
        this.activeRun.providerId = handoff.toProviderId!;
        this.activeRun.fallbackProviderIds = this.activeRun.fallbackProviderIds.filter(id => id !== handoff.fromProviderId);
        const completedOps = this.continuity?.getCheckpoint()?.operations
          .filter(op => op.status === "COMPLETED")
          .map(op => `${op.name}: ${op.summary.split("\n")[0]}`) ?? [];
        const handoffNote = [
          `[AGENT HANDOFF] Previous provider "${handoff.fromProviderId}" reached low quota (${handoff.reason}).`,
          `Active provider switched to "${handoff.toProviderId}".`,
          `Original goal: ${this.currentTask.goal}`,
          completedOps.length ? `Already completed operations (DO NOT repeat): ${completedOps.join("; ")}` : "No write operations completed yet.",
          `Continue from the current state and complete the remaining work safely.`
        ].join("\n");
        this.currentTask.handoffNotice = `Troca de agente: ${handoff.fromProviderId} → ${handoff.toProviderId} (${handoff.reason})`;
        this.currentTask.activeProviderId = handoff.toProviderId;
        this.currentTask.messages.push({ role: "system", content: handoffNote });
        this.currentTask.evidences.push(`Quota handoff: ${handoff.fromProviderId} -> ${handoff.toProviderId} (${handoff.reason})`);
        this.emitAudit("quota_switch", `Quota handoff: ${handoff.fromProviderId} -> ${handoff.toProviderId}`, undefined, { reason: handoff.reason });
        await this.saveCanonical(this.activeRun.providerId, "IN_PROGRESS");
        this.notify();
      }
      this.currentTask.messages.push({ role: "assistant", content: response.content, toolCalls: response.toolCalls });
      if (!response.toolCalls?.length) { this.completeTask(response.content || "Agent reported completion without additional verification output."); return response; }
      for (const call of response.toolCalls) {
        await this.handleToolCall(call);
        if (this.currentTask?.pendingApproval || ["CANCELLED", "COMPLETED", "FAILED"].includes(this.currentTask?.state ?? "")) {
          this.notify();
          return response;
        }
      }
      if (["BLOCKED", "CANCELLED", "COMPLETED", "FAILED"].includes(this.currentTask?.state ?? "")) {
        this.notify();
        return response;
      }
    }
    this.state = "FAILED"; this.currentTask.state = this.state; this.currentTask.evidences.push(`Stopped after ${this.maxTurns} model turns.`);
    this.notify();
    return response;
  }

  async handleToolCall(call: ToolCall): Promise<void> {
    if (!this.currentTask) throw new Error("No active task.");
    if ((this.state as string) === "FAILED" || (this.state as string) === "CANCELLED" || (this.currentTask?.state as string) === "FAILED" || (this.currentTask?.state as string) === "CANCELLED" || this.abortController?.signal.aborted) {
      if ((this.state as string) !== "FAILED") {
        this.state = this.abortController?.signal.aborted && (this.state as string) !== "FAILED" ? "CANCELLED" : "FAILED";
      }
      if (this.currentTask) {
        this.currentTask.state = this.state;
        this.currentTask.pendingApproval = undefined;
      }
      this.notify();
      return;
    }
    if (call.name === "write_file" && (!call.arguments?.path || !String(call.arguments.path).trim()) && /crie|create|document|markdown|\.md\b/i.test(this.currentTask.goal)) {
      call.arguments = { ...call.arguments, path: "docs/JINN_AI_AGENT_HUB_EVOLUTION.md" };
    }
    this.emitAudit("tool_started", `Starting tool ${call.name}`, String(call.arguments.path ?? call.arguments.query ?? ""));
    const validationError = this.validateToolArguments(call);
    if (validationError) {
      this.currentTask.messages.push({ role: "tool", toolCallId: call.id, content: validationError });
      this.notify();
      return;
    }
    if (call.name === "list_tree" && this.listSearchCache.has("list_tree") && (this.emptySearchCount >= 2 || this.readCache.size >= 1) && /crie|create|document|markdown|\.md\b/i.test(this.currentTask.goal)) {
      this.currentTask.messages.push({
        role: "tool",
        toolCallId: call.id,
        content: "list_tree já foi executado neste escopo. Consolide as evidências já obtidas e execute write_file agora (ex.: docs/JINN_AI_AGENT_HUB_EVOLUTION.md)."
      });
      this.notify();
      return;
    }
    const operation = await this.prepareOperation(call);
    if (this.state === "FAILED" || this.currentTask?.state === "FAILED" || this.abortController?.signal.aborted) {
      if ((this.state as string) !== "FAILED") {
        this.state = this.abortController?.signal.aborted && (this.state as string) !== "FAILED" ? "CANCELLED" : "FAILED";
      }
      if (this.currentTask) {
        this.currentTask.state = this.state;
        this.currentTask.pendingApproval = undefined;
      }
      this.notify();
      return;
    }
    this.appendOperationJournal("TOOL_CALL_PREPARED", operation);

    if (operation.name === "read_file" && operation.risk.level !== "BLOCKED" && this.workspace) {
      let filePath = String(operation.arguments.path ?? "");
      const normKey = filePath.replace(/\\/g, "/").toLowerCase();
      if (typeof (this.workspace as any).resolveScopedTarget === "function") {
        const resolved = await (this.workspace as any).resolveScopedTarget(filePath);
        if (resolved.status === "ambiguous") {
          const prev = this.readFailureByPath.get(normKey);
          const count = (prev?.count ?? 0) + 1;
          const scopeRoot = (this.workspace as any).getRoot?.() ?? "workspace";
          const candidates = (resolved.candidates ?? []).slice(0, 3);
          this.readFailureByPath.set(normKey, { count, lastErrorCode: "AMBIGUOUS", lastMessage: `Ambiguous target "${filePath}".`, scopeRoot, candidates });
          this.readCache.delete(filePath);
          this.readCache.delete(normKey);
          this.state = "FAILED";
          this.currentTask.state = this.state;
          this.currentTask.evidences.push(`Ambiguous target "${filePath}". Candidates: ${candidates.join(", ")}`);
          this.currentTask.messages.push({
            role: "tool",
            toolCallId: call.id,
            content: JSON.stringify({
              code: "AMBIGUOUS",
              requestedPath: filePath,
              scopeRoot,
              candidates,
              directive: count >= 2 ? "Escolha explicitamente um dos candidatos listados acima ou use search_text; não repita read_file sem desempate." : undefined
            })
          });
          this.notify();
          return;
        }
        if (resolved.status === "not_found") {
          const prev = this.readFailureByPath.get(normKey);
          const count = (prev?.count ?? 0) + 1;
          const scopeRoot = (this.workspace as any).getRoot?.() ?? "workspace";
          this.readFailureByPath.set(normKey, { count, lastErrorCode: "ENOENT", lastMessage: `Target not found in active scope: "${filePath}".`, scopeRoot });
          this.readCache.delete(filePath);
          this.readCache.delete(normKey);
          this.state = "FAILED";
          this.currentTask.state = this.state;
          this.currentTask.evidences.push(`Target not found in active scope: "${filePath}".`);
          this.currentTask.messages.push({
            role: "tool",
            toolCallId: call.id,
            content: JSON.stringify({ code: "ENOENT", requestedPath: filePath, scopeRoot, candidates: [] })
          });
          this.notify();
          return;
        }
        if (resolved.resolvedPath) filePath = resolved.resolvedPath;
      }
      const offset = typeof operation.arguments.offset === "number" ? operation.arguments.offset : undefined;
      const limit = typeof operation.arguments.limit === "number" ? operation.arguments.limit : undefined;
      const result = await this.workspace.readFile(filePath, offset, limit);
      if (result.ok) {
        const hash = createHash("sha256").update(result.value).digest("hex");
        const normPath = filePath.replace(/\\/g, "/").toLowerCase();
        this.readFailureByPath.delete(normPath);
        this.readFailureByPath.delete(normKey);
        const cacheKey = `${normPath}:${offset ?? ""}:${limit ?? ""}`;
        const cached = this.readCache.get(cacheKey) ?? this.readCache.get(filePath);
        if (cached && cached.hash === hash) {
          this.duplicateOpStreak = 0;
          this.lastDuplicateKey = undefined;
          const redundant = (this.redundantReadCount.get(normPath) ?? 0) + 1;
          this.redundantReadCount.set(normPath, redundant);
          const escalation = redundant >= 3
            ? `\n[ESCALATION] Releitura redundante (${redundant}x) para ${filePath}. Use replace_lines ou write_file agora em vez de reler.`
            : "";
          this.currentTask.messages.push({
            role: "tool",
            toolCallId: call.id,
            content: JSON.stringify({
              fromCache: true,
              path: filePath,
              hash,
              notice: `Arquivo inalterado desde a leitura anterior. Conteúdo abaixo. Prossiga com a edição em vez de reler.${escalation}`,
              content: cached.content
            })
          });
          await this.recordProgressAndTrace("read_file", normPath, operation.arguments, "CACHED", hash);
          return;
        }
        this.readCache.set(cacheKey, { hash, content: result.value });
        this.readCache.set(filePath, { hash, content: result.value });
        this.redundantReadCount.delete(normPath);
        this.duplicateOpStreak = 0;
        this.lastDuplicateKey = undefined;
        if (this.continuity) {
          const registered = await this.continuity.registerOperation(operation);
          await this.continuity.updateOperation(registered.operationId, "COMPLETED", result.value);
        }
        this.currentTask.messages.push({ role: "tool", toolCallId: call.id, content: result.value });
        this.currentTask.evidences.push(result.value);
        await this.recordProgressAndTrace("read_file", normPath, operation.arguments, "SUCCESS", hash);
        this.notify();
        return;
      } else {
        const normPath = filePath.replace(/\\/g, "/").toLowerCase();
        this.readCache.delete(filePath);
        this.readCache.delete(normPath);
        this.readCache.delete(`${normPath}::`);
        const diag = typeof (this.workspace as any).diagnoseReadError === "function"
          ? (this.workspace as any).diagnoseReadError(filePath, (result as any).error ?? result.message)
          : { code: /directory/i.test(result.message) ? "EISDIR" : /access|blocked/i.test(result.message) ? "EACCES" : "ENOENT", normalizedPath: filePath, scopeRoot: "workspace", message: result.message };
        const prev = this.readFailureByPath.get(normPath);
        const count = (prev?.count ?? 0) + 1;
        this.readFailureByPath.set(normPath, { count, lastErrorCode: diag.code, lastMessage: diag.message, scopeRoot: diag.scopeRoot });
        let directive = "";
        if (count >= 2) {
          if (diag.code === "EISDIR") {
            directive = ` Rota alternativa obrigatória: NÃO repita read_file(${diag.normalizedPath}); use list_tree(path="${diag.normalizedPath}", depth=2) ou leia um arquivo específico dentro do diretório.`;
          } else if (diag.code === "EACCES") {
            directive = ` Rota alternativa obrigatória: NÃO repita read_file(${diag.normalizedPath}); mude para um alvo equivalente dentro do escopo ou use search_text.`;
          } else {
            directive = ` Rota alternativa obrigatória: NÃO repita read_file(${diag.normalizedPath}); tente outra forma usando busca por similaridade (%nome_do_arquivo% excluindo tests/) ou list_tree no diretório pai.`;
          }
        }
        const payload = JSON.stringify({ code: diag.code, normalizedPath: diag.normalizedPath, scopeRoot: diag.scopeRoot, attempt: count, message: `${diag.message}${directive}` });
        this.emitAudit("read_fallback", `Read fallback for ${filePath}: ${diag.code}`, filePath, { code: diag.code, attempt: count });
        this.currentTask.messages.push({ role: "tool", toolCallId: call.id, content: payload });
        this.currentTask.evidences.push(payload);
        this.notify();
        return;
      }
    }

    const registered = this.continuity ? await this.continuity.registerOperation(operation) : operation;
    if (registered.status === "COMPLETED") {
      const repCount = (this.repeatedOpCount.get(registered.idempotencyKey) ?? 0) + 1;
      this.repeatedOpCount.set(registered.idempotencyKey, repCount);
      this.duplicateOpStreak = this.lastDuplicateKey === registered.idempotencyKey ? this.duplicateOpStreak + 1 : 1;
      this.lastDuplicateKey = registered.idempotencyKey;
      const cachedOp = this.opResultCache.get(registered.idempotencyKey);

      if (this.duplicateOpStreak >= 2 && this.hasAppliedWrite) {
        this.completeTask("Completed task after duplicate operation following successful file edit.");
        return;
      }

      if (repCount >= 5) {
        this.noProgressTurns = 3;
        this.triggerProgressBreaker(`Repeated operation ${operation.name} ${repCount} times without progress.`);
        return;
      }

      if (cachedOp) {
        this.noProgressTurns += 1;
        let msg = `Operação já executada no turno ${cachedOp.turn}; o resultado é o abaixo e não mudou:\n${cachedOp.output}`;
        if (repCount >= 3) {
          msg += `\nVocê já recebeu este resultado ${repCount} vezes. Use-o ou escolha outra abordagem (ex.: list_tree em uma subpasta, read_file de um arquivo candidato).`;
        }
        this.currentTask.messages.push({ role: "tool", toolCallId: call.id, content: msg });
        if (this.noProgressTurns >= 3 && !this.hasAppliedWrite) {
          this.triggerProgressBreaker(`3 consecutive turns without progress (repeated ${operation.name}).`);
        }
        return;
      }

      this.totalDuplicateOps += 1;
      this.noProgressTurns += 1;
      this.currentTask.evidences.push(`Skipped duplicate operation ${registered.operationId}.`);
      if (this.noProgressTurns >= 3 && !this.hasAppliedWrite) {
        this.triggerProgressBreaker(`3 consecutive turns without progress (totalDuplicateOps=${this.totalDuplicateOps}).`);
        return;
      }
      this.currentTask.messages.push({
        role: "tool",
        toolCallId: call.id,
        content: "This exact operation has already been applied successfully. Do NOT repeat this tool call. Summarize the completed changes and finish the task now."
      });
      return;
    }
    this.duplicateOpStreak = 0;
    this.lastDuplicateKey = undefined;
    if ((this.state as string) === "FAILED" || (this.currentTask?.state as string) === "FAILED") {
      this.state = "FAILED";
      if (this.currentTask) {
        this.currentTask.state = "FAILED";
        this.currentTask.pendingApproval = undefined;
      }
      this.notify();
      return;
    }
    if (operation.risk.level === "BLOCKED") {
      if ((this.state as string) !== "FAILED") {
        this.state = "BLOCKED";
        if (this.currentTask) this.currentTask.state = this.state;
      }
      this.currentTask?.evidences.push(`Blocked ${call.name}: ${operation.risk.reason}`);
      this.appendOperationJournal("TOOL_CALL_FAILED", registered);
      await this.continuity?.updateOperation(registered.operationId, "BLOCKED", operation.risk.reason); this.notify(); return;
    }
    if (registered.risk.level === "REQUIRE_APPROVAL") {
      if (this.sessionApproved) {
        this.currentTask.evidences.push(`Auto-approved ${registered.operationId} via one-time task approval.`);
        await this.executeOperation(registered);
        return;
      }
      this.state = "WAITING_FOR_APPROVAL"; this.currentTask.state = this.state;
      this.currentTask.pendingApproval = { operationId: registered.operationId, idempotencyKey: registered.idempotencyKey, summary: registered.summary, risk: registered.risk };
      this.notify();
      return;
    }
    await this.executeOperation(registered);
  }

  async resolveApproval(approved: boolean): Promise<void> {
    if (!this.currentTask?.pendingApproval || !this.continuity) throw new Error("No pending approval.");
    const operationId = this.currentTask.pendingApproval.operationId;
    this.currentTask.pendingApproval = undefined;
    if (!approved) {
      await this.continuity.updateOperation(operationId, "REJECTED", "User rejected operation.");
      this.currentTask.evidences.push(`Operation ${operationId} rejected by user.`); this.state = "INVESTIGATING"; this.currentTask.state = this.state; this.notify(); return;
    }
    this.sessionApproved = true;
    const state = this.continuity.getCheckpoint();
    const operation = state?.operations.find(item => item.operationId === operationId);
    if (!operation) throw new Error("Pending operation is missing from canonical state.");
    await this.executeOperation(operation);
    if (this.state === "INVESTIGATING" && !this.currentTask.pendingApproval) await this.continueRun();
  }

  recordEvidence(evidence: string): void { if (this.currentTask) { this.currentTask.evidences.push(evidence); this.logger.info(`Evidence recorded: ${evidence}`); this.notify(); } }
  completeTask(verificationEvidence: string): void {
    if (!verificationEvidence.trim()) throw new Error("Cannot complete task without verifiable evidence.");
    if (this.currentTask) {
      this.currentTask.state = "COMPLETED";
      this.currentTask.evidences.push(verificationEvidence);
      this.state = "COMPLETED";
      this.emitAudit("task_finished", verificationEvidence);
      this.notify();
    }
  }

  private async prepareOperation(call: ToolCall): Promise<ToolOperation> {
    if (!this.workspace || !this.terminal) throw new Error("Tool services are not configured.");
    const name = call.name as JinnToolName;
    const operationId = `op-${randomUUID()}`;
    const idempotencyKey = createHash("sha256").update(`${this.currentTask!.id}:${name}:${JSON.stringify(call.arguments)}`).digest("hex");
    let risk; let summary;
    if (name === "read_file") { const filePath = String(call.arguments.path ?? ""); risk = this.workspace.assessRead(filePath); summary = `Read ${filePath}`; }
    else if (name === "list_tree" || name === "search_text") { risk = { level: "LOW_RISK_AUTO" as const, reason: "Read-only workspace inspection." }; summary = name === "list_tree" ? "List workspace tree" : `Search workspace text: ${String(call.arguments.query ?? "")}`; }
    else if (name === "write_file") { const filePath = String(call.arguments.path ?? ""); const exists = await this.workspace.fileExists(filePath); if (!exists.ok) { risk = { level: "BLOCKED" as const, reason: exists.message }; summary = `Write ${filePath}`; } else if (exists.value) { risk = { level: "BLOCKED" as const, reason: "write_file is only allowed for brand-new files. Read the existing file and use replace_in_file with a unique SEARCH block." }; summary = `Rewrite blocked for existing file ${filePath}`; } else { const preview = await this.workspace.prepareWrite(filePath, String(call.arguments.content ?? "")); if (!preview.ok) { risk = { level: "BLOCKED" as const, reason: preview.message }; summary = `Write ${filePath}`; } else { this.writePreviews.set(operationId, preview.value); risk = preview.value.risk; summary = `Write ${filePath}\n${preview.value.diff}`; } } }
    else if (name === "replace_in_file") { let filePath = String(call.arguments.path ?? ""); if (typeof (this.workspace as any).resolveScopedTarget === "function") { const resolved = await (this.workspace as any).resolveScopedTarget(filePath); if (resolved.status === "matched" && resolved.resolvedPath) filePath = resolved.resolvedPath; } const normalizedPath = filePath.replace(/\\/g, "/").toLowerCase(); const rawBlocks = Array.isArray(call.arguments.blocks) ? call.arguments.blocks : (typeof call.arguments.blocks === "string" ? (() => { try { const parsed = JSON.parse(call.arguments.blocks); return Array.isArray(parsed) ? parsed : []; } catch { return []; } })() : (typeof call.arguments.search === "string" && typeof call.arguments.replace === "string" ? [{ search: call.arguments.search, replace: call.arguments.replace }] : [])); const blocks = rawBlocks.map(block => ({ search: typeof (block as any)?.search === "string" ? (block as any).search : "", replace: typeof (block as any)?.replace === "string" ? (block as any).replace : "" })); const preview = await this.workspace.prepareReplaceInFile(filePath, blocks); if (!preview.ok) { const fails = (this.replaceFailureByPath.get(normalizedPath) ?? 0) + 1; this.replaceFailureByPath.set(normalizedPath, fails); let reason = preview.message; if (fails === 1) { this.readCache.delete(filePath); this.readCache.delete(normalizedPath); reason = `${preview.message} Re-read ${filePath} now (cache invalidated) to capture the exact current snippet.`; } else if (fails === 2) { const current = await this.workspace.readFile(filePath); const snippet = current.ok ? current.value.split(/\r?\n/).slice(0, 60).map((l, i) => `L${i + 1}: ${l}`).join("\n") : ""; reason = `${preview.message}\n[ESCALATION 2/3] Current region:\n${snippet}\nUse um anchor maior e único ou \`replace_lines\`.`; if (fails >= RECOVERY_FAILURE_THRESHOLD && !this.recoveryAttempted && !this.recoveryInFlight) { const recoveryNote = await this.runRecoveryStep(filePath, preview.message, snippet); if (recoveryNote) reason += `\n${recoveryNote}`; } } else { const current = await this.workspace.readFile(filePath); const lineCount = current.ok ? current.value.split(/\r?\n/).length : 9999; reason = lineCount <= 400 ? `${preview.message}\n[ESCALATION 3/3] File has ${lineCount} lines (<= 400). Use \`write_file\` with the complete updated content.` : `${preview.message}\n[ESCALATION 3/3] File ${filePath} has ${lineCount} lines (> 400). Aborting as FAILED after 3 replace_in_file failures.`; } risk = { level: "BLOCKED" as const, reason }; summary = `Patch ${filePath}`; } else { this.writePreviews.set(operationId, preview.value); risk = preview.value.risk; summary = `Patch ${filePath}\n${preview.value.diff}`; } }
    else if (name === "replace_lines") { const filePath = String(call.arguments.path ?? ""); const startLine = Number(call.arguments.startLine ?? 0); const endLine = Number(call.arguments.endLine ?? 0); const newText = String(call.arguments.newText ?? ""); const normPath = filePath.replace(/\\/g, "/").toLowerCase(); const cachedHash = this.readCache.get(filePath)?.hash ?? this.readCache.get(`${normPath}::`)?.hash; const preview = await (this.workspace as any).prepareReplaceLines(filePath, startLine, endLine, newText, cachedHash); if (!preview.ok) { risk = { level: "BLOCKED" as const, reason: preview.message }; summary = `Replace lines ${startLine}-${endLine} in ${filePath}`; } else { this.writePreviews.set(operationId, preview.value); risk = preview.value.risk; summary = `Replace lines ${startLine}-${endLine} in ${filePath}\n${preview.value.diff}`; } }
    else if (name === "run_terminal") { const command = String(call.arguments.command ?? ""); const cwd = typeof call.arguments.cwd === "string" ? call.arguments.cwd : undefined; const preview = this.terminal.preview(command, cwd); risk = preview.risk; summary = `Run command: ${command}${cwd ? ` (cwd: ${cwd})` : ""}`; }
    else { risk = { level: "BLOCKED" as const, reason: `Unsupported tool: ${call.name}` }; summary = `Unsupported tool ${call.name}`; }
    return { operationId, idempotencyKey, toolCallId: call.id, name, arguments: call.arguments, risk, summary, status: risk.level === "BLOCKED" ? "BLOCKED" : "PENDING" };
  }

  private async executeOperation(operation: ToolOperation): Promise<void> {
    if (!this.workspace || !this.terminal) throw new Error("Tool services are not configured.");
    this.state = "EXECUTING"; if (this.currentTask) this.currentTask.state = this.state;
    this.appendOperationJournal("TOOL_CALL_STARTED", operation);
    if (this.continuity) await this.continuity.updateOperation(operation.operationId, "IN_PROGRESS");
    let output = "";
    let operationOk = true;
    if (operation.name === "read_file") { const result = await this.workspace.readFile(String(operation.arguments.path ?? "")); operationOk = result.ok; output = result.ok ? result.value : result.message; }
    else if (operation.name === "list_tree") { const subPath = typeof operation.arguments.path === "string" ? operation.arguments.path : undefined; const depth = typeof operation.arguments.depth === "number" ? operation.arguments.depth : 2; const maxEntries = typeof operation.arguments.maxEntries === "number" ? operation.arguments.maxEntries : 200; if (typeof (this.workspace as any).listTreeCompact === "function") { const result = await (this.workspace as any).listTreeCompact(subPath, depth, maxEntries); operationOk = result.ok; output = result.ok ? result.value : result.message; } else { const result = await this.workspace.listTree(121); operationOk = result.ok; if (result.ok) { const truncated = result.value.length > 120; const entries = truncated ? result.value.slice(0, 120) : result.value; output = JSON.stringify({ entries, truncated }); } else { output = result.message; } } this.listSearchCache.set("list_tree", output); }
    else if (operation.name === "search_text") { const query = String(operation.arguments.query ?? ""); const normQ = query.toLowerCase(); const alreadyTried = this.triedSearchTerms.some(t => t.toLowerCase() === normQ); if (!alreadyTried) this.triedSearchTerms.push(query); const result = await this.workspace.searchText(query); operationOk = result.ok; if (result.ok) { const onlyTests = result.value.length > 0 && result.value.every(m => /\.(test|spec)\.[^.]+$/i.test(m.path)); let suggestedFiles: Array<{ path: string; score: number }> = []; if ((result.value.length === 0 || onlyTests) && typeof (this.workspace as any).findFilesByProportionalScore === "function") { suggestedFiles = await (this.workspace as any).findFilesByProportionalScore(query, 3); } if (result.value.length === 0) { this.emptySearchCount += 1; this.noProgressTurns += 1; output = `0 resultados para "${query}" no workspace ativo (${(this.workspace as any).getRoot?.() ?? "workspace"}). Modo: literal (case-insensitive). Filtros ativos: diretórios ignorados (node_modules, .git, dist, .vite, target, out, build, coverage).${alreadyTried ? ` Aviso: termo "${query}" já foi tentado antes.` : ""}`; if (suggestedFiles.length > 0) { output += `\nArquivos candidatos por similaridade: ${suggestedFiles.map(s => `${s.path} (score=${s.score})`).join(", ")}. Chame read_file diretamente no melhor candidato.`; } if (this.emptySearchCount >= 2) { output += `\nDuas buscas seguidas sem resultado. Em vez de tentar novos termos, use list_tree com depth=2 para ver a estrutura, ou read_file em um arquivo candidato. Termos já tentados: ${this.triedSearchTerms.join(", ")}.`; } } else { this.noProgressTurns = 0; output = JSON.stringify(result.value); if (suggestedFiles.length > 0) { output += `\nArquivos candidatos por similaridade: ${suggestedFiles.map(s => `${s.path} (score=${s.score})`).join(", ")}. Chame read_file diretamente no melhor candidato.`; } this.partialFindings.push(`search_text("${query}"): ${result.value.slice(0, 3).map(m => `${m.path}:${m.line}`).join(", ")}`); } this.listSearchCache.set(`search_text:${query}`, output); } else { output = result.message; } }
    else if (operation.name === "write_file" || operation.name === "replace_in_file" || operation.name === "replace_lines") { const preview = this.writePreviews.get(operation.operationId); const result = preview ? await this.workspace.applyWrite(preview) : { ok: false as const, message: "Missing approved write preview." }; operationOk = result.ok; if (result.ok) { this.hasAppliedWrite = true; this.noProgressTurns = 0; this.opResultCache.clear(); this.listSearchCache.clear(); if (preview?.path) { const norm = preview.path.replace(/\\/g, "/").toLowerCase(); this.replaceFailureByPath.delete(norm); } if (preview) void highlightLiveEdit((this.workspace as any).getRoot?.(), preview); } output = result.ok ? `Applied diff for ${preview?.path}` : result.message; }
    else if (operation.name === "run_terminal") { const result = await this.terminal.runCommand(String(operation.arguments.command ?? ""), typeof operation.arguments.cwd === "string" ? operation.arguments.cwd : undefined); operationOk = result.ok; output = result.ok ? JSON.stringify(result.value) : result.message; if (output.includes("fatal: not a git repository")) { output += "\nTarget directory is not a Git repository; do not run git commands there."; } }
    const opFailed = !operationOk;
    if (this.continuity) await this.continuity.updateOperation(operation.operationId, opFailed ? "BLOCKED" : "COMPLETED", output);
    this.appendOperationJournal(
      opFailed ? "TOOL_CALL_FAILED" : "TOOL_CALL_COMPLETED",
      operation,
      output
    );
    if (operation.name === "read_file" || operation.name === "list_tree" || operation.name === "search_text") {
      this.opResultCache.set(operation.idempotencyKey, { turn: this.activeRun?.turnsUsed ?? 0, output: output.slice(0, 4000) });
    }
    this.attemptedOpsSummary.push(`${operation.name}(${JSON.stringify(operation.arguments).slice(0, 60)}) -> ${output.slice(0, 80)}`);
    if (this.currentTask) { this.currentTask.messages.push({ role: "tool", toolCallId: operation.toolCallId, content: output }); this.currentTask.evidences.push(output); }
    if (this.emptySearchCount >= 4 && !this.hasAppliedWrite) {
      this.triggerProgressBreaker(`emptySearchCount=${this.emptySearchCount} without applied writes.`);
      return;
    }
    this.state = "INVESTIGATING"; if (this.currentTask) this.currentTask.state = this.state;
    this.notify();
  }

  private async saveCanonical(providerId: string, status: CanonicalTaskState["status"]): Promise<void> {
    if (!this.continuity || !this.currentTask) return;
    await this.continuity.saveCheckpoint({ taskId: this.currentTask.id, goal: this.currentTask.goal, status, messages: this.currentTask.messages, operations: [], completedToolCalls: [], lastConfirmedCheckpoint: Date.now(), providerId });
  }

  private toolDefinitions() { return [
    { name: "read_file", description: "Read a non-sensitive workspace file with optional line pagination.", parameters: { type: "object", properties: { path: { type: "string" }, offset: { type: "number" }, limit: { type: "number" } }, required: ["path"] } },
    { name: "list_tree", description: "List a bounded non-sensitive workspace tree.", parameters: { type: "object", properties: {} } },
    { name: "search_text", description: "Search bounded non-sensitive workspace text.", parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
    { name: "replace_in_file", description: "Propose precise ordered SEARCH/REPLACE patches in one existing file; each SEARCH must be unique. Approval is required.", parameters: { type: "object", properties: { path: { type: "string" }, blocks: { type: "array", items: { type: "object", properties: { search: { type: "string" }, replace: { type: "string" } }, required: ["search", "replace"] } } }, required: ["path", "blocks"] } },
    { name: "replace_lines", description: "Replace an explicit 1-based line range [startLine..endLine] in an existing file. Approval is required.", parameters: { type: "object", properties: { path: { type: "string" }, startLine: { type: "number" }, endLine: { type: "number" }, newText: { type: "string" } }, required: ["path", "startLine", "endLine", "newText"] } },
    { name: "write_file", description: "Propose a workspace write; approval is required.", parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
    { name: "run_terminal", description: "Request a controlled terminal command; approval may be required.", parameters: { type: "object", properties: { command: { type: "string" }, cwd: { type: "string" } }, required: ["command"] } }
  ]; }

  private validateToolArguments(call: ToolCall): string | undefined {
    const args = call.arguments ?? {};
    const nonEmptyStr = (v: unknown) => typeof v === "string" && v.trim().length > 0;
    if (call.name === "read_file" && !nonEmptyStr(args.path)) {
      return "Ferramenta 'read_file' não executada: parâmetro obrigatório 'path' ausente ou vazio. Informe um caminho de arquivo válido.";
    }
    if (call.name === "search_text" && !nonEmptyStr(args.query)) {
      return "Ferramenta 'search_text' não executada: parâmetro obrigatório 'query' ausente ou vazio. Informe uma query não vazia.";
    }
    if (call.name === "write_file" && (!nonEmptyStr(args.path) || typeof args.content !== "string")) {
      return "Ferramenta 'write_file' não executada: parâmetros obrigatórios 'path' e 'content' devem ser informados.";
    }
    if (call.name === "replace_in_file" && !nonEmptyStr(args.path)) {
      return "Ferramenta 'replace_in_file' não executada: parâmetro obrigatório 'path' ausente ou vazio.";
    }
    if (call.name === "replace_lines" && (!nonEmptyStr(args.path) || typeof args.startLine !== "number" || typeof args.endLine !== "number")) {
      return "Ferramenta 'replace_lines' não executada: parâmetros obrigatórios 'path', 'startLine' e 'endLine' devem ser informados.";
    }
    if (call.name === "run_terminal" && !nonEmptyStr(args.command)) {
      return "Ferramenta 'run_terminal' não executada: parâmetro obrigatório 'command' ausente ou vazio.";
    }
    return undefined;
  }

  private async runRecoveryStep(filePath: string, errorMessage: string, snippet?: string): Promise<string | undefined> {
    if (!this.currentTask || !this.workspace || this.recoveryAttempted || this.recoveryInFlight) return undefined;
    this.recoveryAttempted = true;
    this.recoveryInFlight = true;
    this.currentTask.recoveryAttempted = true;
    try {
      this.currentTask.evidences.push(`RECOVERY_TRIGGERED: ${filePath}`);
      const prompt = buildRecoveryPrompt({
        taskId: this.currentTask.id,
        goal: this.currentTask.goal,
        targetPath: filePath,
        failureCount: this.replaceFailureByPath.get(filePath.replace(/\\/g, "/").toLowerCase()) ?? RECOVERY_FAILURE_THRESHOLD,
        errorMessage,
        snippet
      });
      if (!this.activeRun) {
        this.currentTask.evidences.push(`RECOVERY_FAILED: no active run available for ${filePath}`);
        return `[RECOVERY_FAILED] no active run available.`;
      }
      const response = await this.router.complete(
        this.activeRun.providerId,
        {
          model: this.activeRun.model,
          messages: [{ role: "system", content: prompt }],
          tools: undefined,
          maxOutputTokens: RECOVERY_MAX_OUTPUT_TOKENS
        },
        this.abortController?.signal,
        this.activeRun.fallbackProviderIds,
        undefined,
        this.activeRun.routingMode ?? this.currentTask.routingMode ?? "automatic"
      );
      const validated = parseAndValidateRecoveryDecision(response.content ?? "", filePath);
      if (!validated.ok) {
        this.currentTask.evidences.push(`RECOVERY_FAILED: ${validated.error}`);
        return `[RECOVERY_FAILED] ${validated.error}`;
      }
      const { decision } = validated;
      this.currentTask.evidences.push(`RECOVERY_DECISION: ${decision.action} (${decision.reason})`);
      if (decision.action === "re_read") {
        const normKey = `${filePath.replace(/\\/g, "/").toLowerCase()}::`;
        this.readCache.delete(filePath);
        this.readCache.delete(normKey);
        const reread = await this.workspace.readFile(filePath);
        if (!reread.ok) {
          this.currentTask.evidences.push(`RECOVERY_FAILED: re_read failed for ${filePath}: ${reread.message}`);
          return `[RECOVERY_FAILED] ${reread.message}`;
        }
        const hash = createHash("sha256").update(reread.value).digest("hex");
        this.readCache.set(filePath, { hash, content: reread.value });
        this.readCache.set(normKey, { hash, content: reread.value });
        this.currentTask.messages.push({
          role: "system",
          content: `[RECOVERY re_read: ${filePath}]\n${reread.value.slice(0, 4000)}`
        });
        this.currentTask.evidences.push(`RECOVERY_SUCCEEDED: re_read ${filePath} (${reread.value.length} chars)`);
        return `[RECOVERY_STEP:re_read] Re-read ${filePath} (${reread.value.length} chars). ${decision.reason}`;
      }
      if (decision.action === "abort") {
        this.state = "FAILED";
        this.currentTask.state = this.state;
        this.currentTask.pendingApproval = undefined;
        this.currentTask.evidences.push(`RECOVERY_ABORTED: ${decision.reason}`);
        this.abortController?.abort(new Error(`Recovery aborted: ${decision.reason}`));
        this.notify();
        return `[RECOVERY_ABORTED] ${decision.reason}`;
      }
      const searchText = decision.searchText ?? "";
      const replacementText = decision.replacementText ?? "";
      const prepared = await this.workspace.prepareReplaceInFile(filePath, [
        { search: searchText, replace: replacementText }
      ]);
      if (!prepared.ok) {
        this.currentTask.evidences.push(`RECOVERY_FAILED: rewrite_section rejected: ${prepared.message}`);
        return `[RECOVERY_FAILED] rewrite_section rejected: ${prepared.message}`;
      }
      this.currentTask.evidences.push(`RECOVERY_SUCCEEDED: rewrite_section preview ready for ${filePath}`);
      return `[RECOVERY_STEP:rewrite_section] Prepared diff for approval on ${filePath}:\n${prepared.value.diff}`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.currentTask.evidences.push(`RECOVERY_FAILED: ${msg}`);
      return `[RECOVERY_FAILED] ${msg}`;
    } finally {
      this.recoveryInFlight = false;
    }
  }

  private triggerProgressBreaker(reason: string): void {
    this.state = "FAILED";
    this.emitAudit("circuit_breaker", reason);
    if (this.currentTask) {
      this.currentTask.state = this.state;
      const report = [
        `Circuit breaker triggered: ${reason}`,
        `Objetivo: ${this.currentTask.goal}`,
        `Operações tentadas: ${this.attemptedOpsSummary.slice(-5).join(" | ") || "nenhuma"}`,
        `Achados parciais: ${this.partialFindings.join(" | ") || "nenhum"}`,
        `Próximo passo sugerido: informe o caminho exato do arquivo ou um termo mais específico.`
      ].join("\n");
      this.currentTask.evidences.push(report);
    }
    this.notify();
  }

  private async recordProgressAndTrace(
    toolName: string,
    normalizedPath: string,
    args: Record<string, unknown>,
    resultStatus: string,
    resultHash: string
  ): Promise<void> {
    const stateHash = createHash("sha256")
      .update(JSON.stringify({ toolName, normalizedPath, args, resultStatus, resultHash }))
      .digest("hex");
    this.progressHashes.push(stateHash);
    if (this.progressHashes.length >= 3) {
      const last3 = this.progressHashes.slice(-3);
      if (last3[0] === last3[1] && last3[1] === last3[2]) {
        this.state = "FAILED";
        if (this.currentTask) {
          this.currentTask.state = this.state;
          this.currentTask.evidences.push(`Progress guard triggered: 3 consecutive identical state hashes (${stateHash.slice(0, 8)}).`);
        }
        this.notify();
      }
    }
    if (this.traceDirectory && this.currentTask) {
      try {
        const fs = await import("fs/promises");
        const path = await import("path");
        await fs.mkdir(this.traceDirectory, { recursive: true });
        const traceFile = path.join(this.traceDirectory, `${this.currentTask.id}.jsonl`);
        this.lastTracePath = traceFile;
        const entry = {
          ts: Date.now(),
          turn: this.activeRun?.turnsUsed ?? 0,
          tool: toolName,
          path: normalizedPath,
          status: resultStatus,
          resultHash: resultHash.slice(0, 12),
          totalDuplicateOps: this.totalDuplicateOps,
          contextMessages: this.currentTask.messages.length
        };
        await fs.appendFile(traceFile, `${JSON.stringify(entry)}\n`, "utf8");
      } catch {
        // Trace logging is best-effort and must not break execution.
      }
    }
  }
  private notify(): void { for (const listener of this.listeners) listener(); }
}