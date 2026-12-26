/**
 * Provider-neutral contracts. Provider adapters must implement these contracts;
 * provider-specific request/response formats must not leak into the router.
 */
export interface ProviderCapabilities {
  chat: boolean;
  streaming: boolean;
  toolCalling: boolean;
  vision: boolean;
  maxContextTokens?: number;
}

export interface ProviderHealth {
  available: boolean;
  checkedAt: number;
  reason?: string;
  retryAfterMs?: number;
}

export interface ProviderModel {
  id: string;
  displayName: string;
  capabilities: ProviderCapabilities;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  toolCallId: string;
  output: string;
  isError?: boolean;
}

export interface AgentMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  toolCalls?: ToolCall[];
  toolCallId?: string;
}

export interface AgentRequest {
  model: string;
  messages: AgentMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  tools?: { name: string; description: string; parameters: Record<string, unknown> }[];
}

export type QuotaStatus = "AVAILABLE" | "LOW" | "EXHAUSTED" | "UNKNOWN";

export interface QuotaSnapshot {
  providerId: string;
  status: QuotaStatus;
  remainingPercent?: number;
  resetAt?: number;
  observedAt: number;
  source: string;
}

export interface QuotaHandoffSignal {
  fromProviderId: string;
  toProviderId?: string;
  remainingPercent?: number;
  reason: string;
}

export interface AgentResponse {
  content: string;
  model: string;
  toolCalls?: ToolCall[];
  inputTokens?: number;
  outputTokens?: number;
  requestId?: string;
  remainingQuotaPercent?: number;
  quotaHandoff?: QuotaHandoffSignal;
}

export class ProviderRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly retryAfterMs?: number,
    readonly kind: "authentication" | "quota_exceeded" | "rate_limit" | "transient" | "request" = "request"
  ) {
    super(message);
    this.name = "ProviderRequestError";
  }
}

/**
 * Reserved provider-facing quota contract for a future optional Jinn Cloud
 * adapter. It deliberately contains no endpoint, account, billing, or auth
 * implementation so Local/BYOK operation remains fully independent.
 */
export interface ProviderQuotaStatus {
  remaining?: number;
  resetAt?: number;
  exceeded?: boolean;
}

export interface AIProvider {
  readonly id: string;
  readonly displayName: string;
  listModels(): Promise<ProviderModel[]>;
  checkHealth(): Promise<ProviderHealth>;
  complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse>;
  stream?(request: AgentRequest, onChunk: (text: string) => void, signal?: AbortSignal): Promise<AgentResponse>;
  getQuotaSnapshot?(): Promise<QuotaSnapshot>;
}

