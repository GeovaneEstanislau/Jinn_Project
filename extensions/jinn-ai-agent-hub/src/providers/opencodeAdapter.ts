import * as vscode from "vscode";
import { AIProvider, AgentRequest, AgentResponse, ProviderHealth, ProviderModel } from "./providerTypes";
import { OpenAIAdapter } from "./openaiAdapter";

export class OpenCodeAdapter extends OpenAIAdapter {
  readonly id = "opencode";
  readonly displayName = "OpenCode";

  constructor(
    secretStorage?: vscode.SecretStorage,
    endpointUrl?: string,
    private readonly isLocalInstance = false
  ) {
    let url = endpointUrl;
    if (!url) {
      try {
        url = vscode.workspace?.getConfiguration?.("jinnAgentHub")?.get<string>("openCodeEndpoint") || "https://api.opencode.ai/v1";
      } catch {
        url = "https://api.opencode.ai/v1";
      }
    }
    super(secretStorage, url, 300000, "opencode", "OpenCode", false);
  }

  override async listModels(): Promise<ProviderModel[]> {
    let modelId = "opencode-coder-v1";
    try {
      const cfgModel = vscode.workspace?.getConfiguration?.("jinnAgentHub")?.get<string>("openCodeModel");
      if (cfgModel) modelId = cfgModel;
    } catch {}
    return [
      {
        id: modelId,
        displayName: `OpenCode (${modelId})`,
        capabilities: { chat: true, streaming: true, toolCalling: true, vision: true, maxContextTokens: 64000 }
      },
      {
        id: "opencode-chat-v1",
        displayName: "OpenCode Chat V1",
        capabilities: { chat: true, streaming: true, toolCalling: true, vision: true, maxContextTokens: 64000 }
      }
    ];
  }

  override async checkHealth(): Promise<ProviderHealth> {
    if (this.isLocalInstance) {
      return { available: true, checkedAt: Date.now() };
    }
    const apiKey = await (this as any).secretStorage?.get(`jinn.provider.opencode.apikey`);
    return apiKey
      ? { available: true, checkedAt: Date.now() }
      : { available: false, checkedAt: Date.now(), reason: "OpenCode API key not configured in SecretStorage." };
  }
}
