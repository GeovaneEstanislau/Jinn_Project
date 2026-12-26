import { AgentState, OrchestratorTask } from "../orchestrator/agentOrchestrator";
import { ProviderModel } from "../providers/providerTypes";

export type CredentialStatus = "configured" | "missing" | "not_required";
export interface ApprovalViewModel { operationId: string; idempotencyKey: string; summary: string; riskLevel: string; reason: string; canOpenDiff: boolean; }
export interface ConversationEntry {
  role: "user" | "assistant" | "system";
  content: string;
}
export interface AgentViewModel {
  state: AgentState;
  taskId?: string;
  goal?: string;
  providerId?: string;
  modelId?: string;
  apiKeyStatus: CredentialStatus;
  providers: { id: string; displayName: string; models: ProviderModel[]; credentialStatus: CredentialStatus }[];
  fallbackProviderIds: string[];
  pendingApproval?: ApprovalViewModel;
  evidences: string[];
  currentTurn?: number;
  focusedFile?: string;
  lastHumanSummary?: string;
  lastRawEvidence?: string;
  lastError?: string;
  handoffNotice?: string;
  startedAt?: number;
  streamingText?: string;
  conversation: ConversationEntry[];
}
export type WebviewToExtensionMessage = { type: "ready" } | { type: "approve" } | { type: "reject"; reason?: string } | { type: "openDiff" } | { type: "configureApiKey"; providerId?: string } | { type: "clearApiKey"; providerId?: string } | { type: "cancelTask" } | { type: "newTask" } | { type: "submitTask"; goal: string; fallbackProviderIds?: string[] } | { type: "selectProviderModel"; providerId: string; modelId: string } | { type: "setFallbackProviders"; providerIds: string[] };
export type ExtensionToWebviewMessage = { type: "state"; state: AgentViewModel } | { type: "error"; message: string };
export function isWebviewMessage(value: unknown): value is WebviewToExtensionMessage { if (!value || typeof value !== "object" || typeof (value as any).type !== "string") return false; const message = value as any; if (["ready", "openDiff", "cancelTask", "newTask"].includes(message.type)) return Object.keys(message).length === 1; if (message.type === "approve") return Object.keys(message).length === 1; if (message.type === "configureApiKey" || message.type === "clearApiKey") return (message.providerId === undefined || typeof message.providerId === "string") && Object.keys(message).every(key => key === "type" || key === "providerId"); if (message.type === "reject") return (message.reason === undefined || typeof message.reason === "string") && Object.keys(message).every(key => key === "type" || key === "reason"); if (message.type === "submitTask") return typeof message.goal === "string" && message.goal.trim().length > 0 && message.goal.length <= 12000 && (message.fallbackProviderIds === undefined || Array.isArray(message.fallbackProviderIds) && message.fallbackProviderIds.every((id: unknown) => typeof id === "string")); if (message.type === "setFallbackProviders") return Array.isArray(message.providerIds) && message.providerIds.every((id: unknown) => typeof id === "string"); return message.type === "selectProviderModel" && typeof message.providerId === "string" && typeof message.modelId === "string"; }
export function toAgentViewModel(task: OrchestratorTask | undefined, state: AgentState, providers: AgentViewModel["providers"], apiKeyStatus: CredentialStatus, providerId?: string, modelId?: string, canOpenDiff = false, fallbackProviderIds: string[] = []): AgentViewModel {
  const evidences = task?.evidences.map(evidence => evidence.slice(0, 1200)) ?? [];
  const lastEvidence = evidences[evidences.length - 1];
  let lastHumanSummary = lastEvidence;
  let lastRawEvidence: string | undefined;
  if (lastEvidence) {
    try {
      if (lastEvidence.startsWith("{") || lastEvidence.startsWith("[")) {
        const parsed = JSON.parse(lastEvidence);
        lastRawEvidence = JSON.stringify(parsed, null, 2);
        lastHumanSummary = "Structured telemetry / event data recorded";
      }
    } catch {}
  }
  const focusedFile = task?.pendingApproval?.summary?.match(/(?:Read|Write|Patch|Rewrite)\s+([^\s\n]+)/i)?.[1]
    || evidences.find(e => /src\/|tests\/|[a-zA-Z0-9_\-]+\.[a-ts-z]+/.test(e))?.match(/([a-zA-Z0-9_\-\.\/]+\.[a-zA-Z0-9]+)/)?.[1];

  const conversation: ConversationEntry[] = (task?.messages ?? [])
    .filter(m => (m.role === "assistant" && m.content?.trim()) || (m.role === "system" && m.content?.includes("[AGENT HANDOFF]")))
    .slice(-20)
    .map(m => ({
      role: m.role as "user" | "assistant" | "system",
      content: (m.content ?? "").slice(0, 2000)
    }));

  return {
    state,
    taskId: task?.id,
    goal: task?.goal,
    providerId: task?.activeProviderId ?? providerId,
    modelId: task?.activeModelId ?? modelId,
    apiKeyStatus,
    providers,
    fallbackProviderIds,
    pendingApproval: task?.pendingApproval ? { ...task.pendingApproval, riskLevel: task.pendingApproval.risk.level, reason: task.pendingApproval.risk.reason, canOpenDiff } : undefined,
    evidences,
    currentTurn: task?.messages.filter(m => m.role === "assistant").length ?? 0,
    focusedFile,
    lastHumanSummary,
    lastRawEvidence,
    lastError: task?.lastError,
    handoffNotice: task?.handoffNotice,
    startedAt: task?.startedAt,
    streamingText: task?.streamingText,
    conversation
  };
}