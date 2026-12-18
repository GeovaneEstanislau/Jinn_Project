import * as vscode from "vscode";
import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel, ProviderRequestError, ToolCall } from "./providerTypes";
import { extractRemainingQuotaPercent, providerErrorDetail, providerErrorKind, providerHttpErrorMessage } from "./providerErrorDetail";

export class OpenAIAdapter implements AIProvider {
  readonly id: string;
  readonly displayName: string;

  constructor(
    private readonly secretStorage: vscode.SecretStorage | undefined,
    private readonly endpointUrl = "https://api.openai.com/v1",
    private readonly timeoutMs = 300000,
    private readonly providerId = "openai",
    private readonly providerName = "OpenAI Compatible",
    private readonly apiKeyOptional = false
  ) { this.id = providerId; this.displayName = providerName; }

  async listModels(): Promise<ProviderModel[]> {
    return [
      { id: "gpt-4o", displayName: "GPT-4o", capabilities: { chat: true, streaming: true, toolCalling: true, vision: true, maxContextTokens: 128000 } },
      { id: "gpt-4o-mini", displayName: "GPT-4o Mini", capabilities: { chat: true, streaming: true, toolCalling: true, vision: true, maxContextTokens: 128000 } }
    ];
  }

  async checkHealth(): Promise<ProviderHealth> {
    if (this.apiKeyOptional) return { available: true, checkedAt: Date.now() };
    const apiKey = await this.secretStorage?.get(`jinn.provider.${this.providerId}.apikey`);
    return apiKey ? { available: true, checkedAt: Date.now() } : { available: false, checkedAt: Date.now(), reason: "API key not configured in SecretStorage." };
  }

  async complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse> {
    return this.request(request, false, undefined, signal);
  }

  async stream(request: AgentRequest, onChunk: (text: string) => void, signal?: AbortSignal): Promise<AgentResponse> {
    return this.request(request, true, onChunk, signal);
  }

  private async request(request: AgentRequest, stream: boolean, onChunk?: (text: string) => void, callerSignal?: AbortSignal): Promise<AgentResponse> {
    const apiKey = await this.secretStorage?.get(`jinn.provider.${this.providerId}.apikey`);
    if (!apiKey && !this.apiKeyOptional) throw new ProviderRequestError("OpenAI-compatible API key is missing. Configure it via Jinn Agent Hub settings.", 401);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error("Provider request timed out.")), this.timeoutMs);
    const abort = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", abort, { once: true });
    try {
      const response = await fetch(`${this.endpointUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model: request.model,
          messages: request.messages.map(message => ({ role: message.role, content: message.content, tool_calls: message.toolCalls?.map(call => ({ id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } })), tool_call_id: message.toolCallId })),
          temperature: request.temperature ?? 0.2,
          max_tokens: request.maxOutputTokens ?? 8192,
          tools: request.tools?.map(tool => ({ type: "function", function: tool })),
          stream
        }),
        signal: controller.signal
      });
      if (!response.ok) {
        const retryAfterMs = this.retryAfterMs(response.headers.get("retry-after"));
        throw new ProviderRequestError(providerHttpErrorMessage("OpenAI-compatible provider", response.status, await providerErrorDetail(response)), response.status, retryAfterMs, providerErrorKind(response.status));
      }
      if (stream) return this.readStream(response, request.model, onChunk);
      return this.normalizeResponse(await response.json() as Record<string, any>, request.model);
    } catch (error: any) {
      if (controller.signal.aborted && !(error instanceof ProviderRequestError)) throw new ProviderRequestError("Provider request cancelled or timed out.");
      throw error;
    } finally {
      clearTimeout(timeout);
      callerSignal?.removeEventListener("abort", abort);
    }
  }

  private async readStream(response: Response, requestedModel: string, onChunk?: (text: string) => void): Promise<AgentResponse> {
    if (!response.body) throw new ProviderRequestError("Streaming response body is unavailable.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = ""; let content = ""; let model = requestedModel; const toolCalls = new Map<number, ToolCall>();
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      buffer += decoder.decode(next.value, { stream: true });
      const lines = buffer.split(/\r?\n/); buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim(); if (!payload || payload === "[DONE]") continue;
        const data = JSON.parse(payload) as Record<string, any>; model = data.model ?? model;
        const delta = data.choices?.[0]?.delta; const text = delta?.content ?? "";
        if (text) { content += text; onChunk?.(text); }
        for (const call of delta?.tool_calls ?? []) {
          const existing = toolCalls.get(call.index) ?? { id: call.id ?? `stream-tool-${call.index}`, name: call.function?.name ?? "", arguments: {} };
          if (call.id) existing.id = call.id;
          if (call.function?.name) existing.name = call.function.name;
          const fragment = call.function?.arguments ?? "";
          if (fragment) (existing as ToolCall & { rawArguments?: string }).rawArguments = `${(existing as ToolCall & { rawArguments?: string }).rawArguments ?? ""}${fragment}`;
          toolCalls.set(call.index, existing);
        }
      }
    }
    const normalized = [...toolCalls.values()].map(call => {
      const raw = (call as ToolCall & { rawArguments?: string }).rawArguments;
      try { return { id: call.id, name: call.name, arguments: raw ? JSON.parse(raw) : {} }; } catch { return { id: call.id, name: call.name, arguments: {} }; }
    });
    return { content, model, toolCalls: normalized.length ? normalized : undefined };
  }

  private normalizeResponse(data: Record<string, any>, requestedModel: string): AgentResponse {
    const message = data.choices?.[0]?.message;
    const toolCalls = message?.tool_calls?.map((call: any) => ({ id: call.id, name: call.function?.name ?? "", arguments: this.parseArguments(call.function?.arguments) }));
    return { content: message?.content ?? "", model: data.model ?? requestedModel, toolCalls, inputTokens: data.usage?.prompt_tokens, outputTokens: data.usage?.completion_tokens, requestId: data.id };
  }

  private parseArguments(value: string | undefined): Record<string, unknown> { try { return value ? JSON.parse(value) : {}; } catch { return {}; } }
  private retryAfterMs(header: string | null): number | undefined {
    if (!header) return undefined;
    const seconds = Number(header); if (!Number.isNaN(seconds)) return Math.max(0, seconds * 1000);
    const timestamp = Date.parse(header); return Number.isNaN(timestamp) ? undefined : Math.max(0, timestamp - Date.now());
  }
}