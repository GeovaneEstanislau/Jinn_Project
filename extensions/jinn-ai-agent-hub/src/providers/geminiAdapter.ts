import * as vscode from "vscode";
import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel, ProviderRequestError, ToolCall } from "./providerTypes";
import { extractRemainingQuotaPercent, providerErrorDetail, providerErrorKind, providerHttpErrorMessage } from "./providerErrorDetail";

export class GeminiAdapter implements AIProvider {
  readonly id = "gemini";
  readonly displayName = "Google Gemini";
  constructor(private readonly secrets: vscode.SecretStorage, private readonly endpointUrl = "https://generativelanguage.googleapis.com/v1beta") {}
  async listModels(): Promise<ProviderModel[]> {
    return [
      { id: "gemini-3.5-flash-lite", displayName: "Gemini 3.5 Flash Lite", capabilities: { chat: true, streaming: false, toolCalling: true, vision: true, maxContextTokens: 1000000 } },
      { id: "gemini-3.5-flash", displayName: "Gemini 3.5 Flash", capabilities: { chat: true, streaming: false, toolCalling: true, vision: true, maxContextTokens: 1000000 } }
    ];
  }
  async checkHealth(): Promise<ProviderHealth> { return (await this.secrets.get("jinn.provider.gemini.apikey")) ? { available: true, checkedAt: Date.now() } : { available: false, checkedAt: Date.now(), reason: "Gemini API key is not configured." }; }
  async complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse> {
    const apiKey = await this.secrets.get("jinn.provider.gemini.apikey");
    if (!apiKey) throw new ProviderRequestError("Gemini API key is missing.", 401);
    const normalizedModel = request.model.replace(/^models\//i, "").trim();
    if (!normalizedModel) throw new ProviderRequestError("Gemini model identifier is missing.", 400);
    const maxOutputTokens = request.maxOutputTokens ?? 8192;
    const contents = request.messages.filter(message => message.role !== "system").map(message => ({ role: message.role === "assistant" ? "model" : "user", parts: message.role === "tool" ? [{ functionResponse: { name: message.toolCallId ?? "tool", response: { output: message.content } } }] : [{ text: message.content }] }));
    if (contents.length === 0 || contents[contents.length - 1].role === "model") contents.push({ role: "user", parts: [{ text: "Continue." }] });
    const response = await fetch(`${this.endpointUrl.replace(/\/$/, "")}/models/${encodeURIComponent(normalizedModel)}:generateContent`, { method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": apiKey }, body: JSON.stringify({ systemInstruction: { parts: request.messages.filter(message => message.role === "system").map(message => ({ text: message.content })) }, contents, generationConfig: { maxOutputTokens }, tools: request.tools?.length ? [{ functionDeclarations: request.tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }] : undefined }), signal });
    if (!response.ok) throw new ProviderRequestError(providerHttpErrorMessage("Gemini", response.status, await providerErrorDetail(response)), response.status, retryAfterMs(response.headers.get("retry-after")), providerErrorKind(response.status));
    const data = await response.json() as any; const parts = data.candidates?.[0]?.content?.parts ?? [];
    const toolCalls: ToolCall[] = parts.filter((part: any) => part.functionCall).map((part: any, index: number) => ({ id: `gemini-${index}`, name: part.functionCall.name, arguments: part.functionCall.args ?? {} }));
    return { content: parts.filter((part: any) => typeof part.text === "string").map((part: any) => part.text).join(""), model: request.model, toolCalls: toolCalls.length ? toolCalls : undefined, remainingQuotaPercent: extractRemainingQuotaPercent(response.headers) };
  }
}

function retryAfterMs(value: string | null): number | undefined { if (!value) return undefined; const seconds = Number(value); return Number.isFinite(seconds) ? seconds * 1000 : undefined; }