import { ProviderRegistry } from "../providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse, ProviderRequestError } from "../providers/providerTypes";

export class AgentRouter {
  constructor(private readonly registry: ProviderRegistry, private readonly retryAttempts = 2, private readonly sleep: (milliseconds: number) => Promise<void> = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds))) {}

  async complete(providerId: string, request: AgentRequest, signal?: AbortSignal, fallbackProviderIds: string[] = []): Promise<AgentResponse> {
    const defaultFallbacks = ["ollama", "openai", "gemini", "anthropic"];
    const mergedFallbacks = [...new Set([providerId, ...fallbackProviderIds, ...defaultFallbacks].filter(Boolean))];
    let lastError: unknown;

    for (const candidateId of mergedFallbacks) {
      const provider: AIProvider | undefined = this.registry.get(candidateId);
      if (!provider) continue;

      const health = await provider.checkHealth();
      if (!health.available) {
        lastError = new Error(health.reason ?? `Provider unavailable: ${candidateId}`);
        continue;
      }

      for (let attempt = 0; attempt <= this.retryAttempts; attempt += 1) {
        try {
          return await provider.complete(request, signal);
        } catch (error) {
          lastError = error;
          if (error instanceof ProviderRequestError && (error.status === 401 || error.status === 402 || error.status === 403 || error.status === 404)) {
            break;
          }
          if (!this.isTransient(error) || attempt === this.retryAttempts) break;
          const retryAfter = error instanceof ProviderRequestError ? error.retryAfterMs : undefined;
          await this.sleep(retryAfter ?? Math.min(1000 * 2 ** attempt, 8000));
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error("No configured provider could complete the request.");
  }

  private isTransient(error: unknown): boolean {
    if (!(error instanceof ProviderRequestError)) return false;
    return error.kind === "rate_limit" || error.kind === "transient" || error.status === 408 || error.status === 409 || error.status === 425 || error.status === 429 || (error.status !== undefined && error.status >= 500);
  }
}

