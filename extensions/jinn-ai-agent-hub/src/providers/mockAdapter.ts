import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel } from "./providerTypes";

export class MockAdapter implements AIProvider {
  constructor(
    readonly id: string = "mock-provider",
    readonly displayName: string = "Mock AI Provider",
    private shouldFail: boolean = false,
    private failureReason: string = "Mock provider simulated failure"
  ) {}

  async listModels(): Promise<ProviderModel[]> {
    return [
      {
        id: "mock-model-v1",
        displayName: "Mock Model v1",
        capabilities: { chat: true, streaming: true, toolCalling: true, vision: false, maxContextTokens: 32768 }
      }
    ];
  }

  async checkHealth(): Promise<ProviderHealth> {
    if (this.shouldFail) {
      return { available: false, checkedAt: Date.now(), reason: this.failureReason };
    }
    return { available: true, checkedAt: Date.now() };
  }

  async complete(request: AgentRequest, signal?: AbortSignal): Promise<AgentResponse> {
    if (signal?.aborted) {
      throw new Error("Request aborted");
    }
    if (this.shouldFail) {
      throw new Error(this.failureReason);
    }

    const lastMessage = request.messages[request.messages.length - 1]?.content || "";
    return {
      content: `[MockResponse via ${this.id}] Acknowledged: "${lastMessage}"`,
      model: request.model,
      inputTokens: 10,
      outputTokens: 15,
      requestId: `mock-req-${Date.now()}`
    };
  }

  setFailure(fail: boolean, reason?: string): void {
    this.shouldFail = fail;
    if (reason) this.failureReason = reason;
  }
}
