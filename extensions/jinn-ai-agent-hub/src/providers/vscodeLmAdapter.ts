import * as vscode from "vscode";
import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel, ProviderRequestError } from "./providerTypes";

export class VsCodeLmAdapter implements AIProvider {
  readonly id = "vscode-lm";
  readonly displayName = "VS Code LM API";

  constructor(private readonly isLocalOnly: () => boolean = () => false) {}

  async listModels(): Promise<ProviderModel[]> {
    if (this.isLocalOnly()) return [];
    const lm = (vscode as any).lm;
    if (!lm?.selectChatModels) return [];
    const models = await lm.selectChatModels({});
    return (models ?? []).map((m: any) => ({
      id: m.id,
      displayName: m.name ?? m.id,
      capabilities: { chat: true, streaming: true, toolCalling: false, vision: false }
    }));
  }

  async checkHealth(): Promise<ProviderHealth> {
    if (this.isLocalOnly()) {
      return { available: false, checkedAt: Date.now(), reason: "VS Code LM API is blocked in localOnly mode." };
    }
    const lm = (vscode as any).lm;
    return lm?.selectChatModels
      ? { available: true, checkedAt: Date.now() }
      : { available: false, checkedAt: Date.now(), reason: "vscode.lm API is not available." };
  }

  async complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse> {
    if (this.isLocalOnly()) {
      throw new ProviderRequestError("VS Code LM API is external and blocked under localOnly mode.", 403, undefined, "request");
    }
    if (signal?.aborted) throw new Error("The operation was aborted.");
    const lm = (vscode as any).lm;
    if (!lm?.selectChatModels) {
      throw new ProviderRequestError("vscode.lm API is not available in this host.", 503, undefined, "transient");
    }
    const models = await lm.selectChatModels({ id: request.model });
    const target = models?.[0];
    if (!target) {
      throw new ProviderRequestError(`VS Code LM model not found: ${request.model}`, 404, undefined, "request");
    }
    const messages = request.messages.map(m => (vscode as any).LanguageModelChatMessage?.User?.(m.content) ?? { content: m.content });
    const tokenSource = new (vscode as any).CancellationTokenSource();
    signal?.addEventListener("abort", () => tokenSource.cancel(), { once: true });
    const response = await target.sendRequest(messages, {}, tokenSource.token);
    let content = "";
    for await (const chunk of response.text) {
      content += chunk;
    }
    return { content, model: request.model };
  }
}
