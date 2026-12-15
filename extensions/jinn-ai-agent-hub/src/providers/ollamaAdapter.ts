import { AgentRequest, AgentResponse, ProviderHealth, ProviderModel } from "./providerTypes";
import { OpenAIAdapter } from "./openaiAdapter";

export class OllamaAdapter extends OpenAIAdapter {
  readonly id = "ollama";
  readonly displayName = "Ollama Local";
  constructor() { super(undefined, "http://127.0.0.1:11434/v1", 60000, "ollama", "Ollama Local", true); }
  override async listModels(): Promise<ProviderModel[]> { return [{ id: "llama3.2", displayName: "llama3.2", capabilities: { chat: true, streaming: true, toolCalling: true, vision: false, maxContextTokens: 32768 } }]; }
  override async checkHealth(): Promise<ProviderHealth> { return { available: true, checkedAt: Date.now() }; }
  override async complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse> { return super.complete(request, signal); }
}