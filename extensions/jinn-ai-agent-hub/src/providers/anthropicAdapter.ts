import * as vscode from "vscode";
import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel, ProviderRequestError, ToolCall } from "./providerTypes";
import { providerErrorDetail, providerErrorKind, providerHttpErrorMessage } from "./providerErrorDetail";

export class AnthropicAdapter implements AIProvider {
  readonly id = "anthropic";
  readonly displayName = "Anthropic Claude";
  constructor(private readonly secrets: vscode.SecretStorage, private readonly endpointUrl = "https://api.anthropic.com/v1/messages") {}
  async listModels(): Promise<ProviderModel[]> { return [{ id: "claude-sonnet-4-5", displayName: "Claude Sonnet", capabilities: { chat: true, streaming: false, toolCalling: true, vision: true, maxContextTokens: 200000 } }]; }
  async checkHealth(): Promise<ProviderHealth> { return (await this.secrets.get("jinn.provider.anthropic.apikey")) ? { available: true, checkedAt: Date.now() } : { available: false, checkedAt: Date.now(), reason: "Anthropic API key is not configured." }; }
  async complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse> {
    const apiKey = await this.secrets.get("jinn.provider.anthropic.apikey");
    if (!apiKey) throw new ProviderRequestError("Anthropic API key is missing.", 401);
    const response = await fetch(this.endpointUrl, { method: "POST", headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: request.model, max_tokens: request.maxOutputTokens ?? 8192, system: request.messages.filter(message => message.role === "system").map(message => message.content).join("\n"), messages: request.messages.filter(message => message.role !== "system").map(message => ({ role: message.role === "tool" ? "user" : message.role, content: message.role === "tool" ? [{ type: "tool_result", tool_use_id: message.toolCallId, content: message.content }] : message.content })), tools: request.tools?.map(tool => ({ name: tool.name, description: tool.description, input_schema: tool.parameters })) }), signal });
    if (!response.ok) throw new ProviderRequestError(providerHttpErrorMessage("Anthropic", response.status, await providerErrorDetail(response)), response.status, retryAfterMs(response.headers.get("retry-after")), providerErrorKind(response.status));
    const data = await response.json() as any;
    const toolCalls: ToolCall[] = (data.content ?? []).filter((part: any) => part.type === "tool_use").map((part: any) => ({ id: part.id, name: part.name, arguments: part.input ?? {} }));
    return { content: (data.content ?? []).filter((part: any) => part.type === "text").map((part: any) => part.text).join(""), model: data.model ?? request.model, toolCalls: toolCalls.length ? toolCalls : undefined, inputTokens: data.usage?.input_tokens, outputTokens: data.usage?.output_tokens, requestId: data.id };
  }
}

function retryAfterMs(value: string | null): number | undefined { if (!value) return undefined; const seconds = Number(value); return Number.isFinite(seconds) ? seconds * 1000 : undefined; }