import * as vscode from "vscode";
import { ProviderRegistry } from "../providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse, ProviderRequestError, QuotaHandoffSignal } from "../providers/providerTypes";

export interface QuotaHandoffConfig {
  autoSwitchOnQuotaLow?: boolean;
  quotaHandoffThresholdPercent?: number;
}

export class AgentRouter {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly retryAttempts = 2,
    private readonly sleep: (milliseconds: number, signal?: AbortSignal) => Promise<void> = defaultAbortableSleep,
    private readonly quotaConfig?: QuotaHandoffConfig
  ) {}

  private getQuotaConfig(): { autoSwitch: boolean; thresholdPercent: number } {
    if (this.quotaConfig) {
      return {
        autoSwitch: this.quotaConfig.autoSwitchOnQuotaLow ?? true,
        thresholdPercent: Math.max(0, Math.min(90, this.quotaConfig.quotaHandoffThresholdPercent ?? 10))
      };
    }
    try {
      const cfg = vscode.workspace?.getConfiguration?.("jinnAgentHub");
      return {
        autoSwitch: cfg?.get<boolean>("autoSwitchOnQuotaLow") ?? true,
        thresholdPercent: Math.max(0, Math.min(90, cfg?.get<number>("quotaHandoffThresholdPercent") ?? 10))
      };
    } catch {
      return { autoSwitch: true, thresholdPercent: 10 };
    }
  }

  private async findNextEligibleProvider(currentId: string, candidateIds: string[]): Promise<string | undefined> {
    for (const id of candidateIds) {
      if (id === currentId) continue;
      const provider = this.registry.get(id);
      if (!provider) continue;
      const health = await provider.checkHealth();
      if (health.available) return id;
    }
    return undefined;
  }

  async complete(providerId: string, request: AgentRequest, signal?: AbortSignal, fallbackProviderIds: string[] = []): Promise<AgentResponse> {
    let maxOutputTokens = request.maxOutputTokens;
    if (maxOutputTokens === undefined) {
      try {
        const cfg = vscode.workspace?.getConfiguration?.("jinnAgentHub");
        maxOutputTokens = cfg?.get<number>("maxOutputTokens") ?? 8192;
      } catch {
        maxOutputTokens = 8192;
      }
    }
    const enhancedRequest = { ...request, maxOutputTokens };
    const mergedFallbacks = [...new Set([providerId, ...fallbackProviderIds].filter(Boolean))];
    let lastError: unknown;
    let exhaustedFrom: QuotaHandoffSignal | undefined;
    const { autoSwitch, thresholdPercent } = this.getQuotaConfig();

    for (const candidateId of mergedFallbacks) {
      const provider: AIProvider | undefined = this.registry.get(candidateId);
      if (!provider) continue;

      const health = await provider.checkHealth();
      if (!health.available) {
        lastError = new Error(health.reason ?? `Provider unavailable: ${candidateId}`);
        continue;
      }

      for (let attempt = 0; attempt <= this.retryAttempts; attempt += 1) {
        if (signal?.aborted) throw createAbortError(signal);
        try {
          const response = await provider.complete(enhancedRequest, signal);
          if (exhaustedFrom && !response.quotaHandoff) {
            response.quotaHandoff = { ...exhaustedFrom, toProviderId: candidateId };
          } else if (
            autoSwitch &&
            response.remainingQuotaPercent !== undefined &&
            response.remainingQuotaPercent <= thresholdPercent
          ) {
            const nextId = await this.findNextEligibleProvider(candidateId, mergedFallbacks);
            if (nextId) {
              response.quotaHandoff = {
                fromProviderId: candidateId,
                toProviderId: nextId,
                remainingPercent: response.remainingQuotaPercent,
                reason: `Remaining quota ${response.remainingQuotaPercent.toFixed(1)}% <= ${thresholdPercent}% threshold.`
              };
            }
          }
          return response;
        } catch (error) {
          lastError = error;
          if (signal?.aborted) throw error;
          if (error instanceof ProviderRequestError && (error.status === 400 || error.status === 401 || error.status === 402 || error.status === 403 || error.status === 404)) {
            break;
          }
          if (!this.isTransient(error) || attempt === this.retryAttempts) {
            if (error instanceof ProviderRequestError && error.status === 503) {
              throw this.formatFinalError(error);
            }
            if (autoSwitch && this.isQuotaExhausted(error)) {
              exhaustedFrom = {
                fromProviderId: candidateId,
                remainingPercent: 0,
                reason: `Provider ${candidateId} exhausted quota/rate limit.`
              };
            }
            break;
          }
          const retryAfter = error instanceof ProviderRequestError ? error.retryAfterMs : undefined;
          const backoffMs = this.isRateLimitOrHighDemand(error)
            ? 1500 * 2 ** attempt
            : Math.min(1000 * 2 ** attempt, 8000);
          await this.sleep(retryAfter ?? backoffMs, signal);
        }
      }
    }

    throw this.formatFinalError(lastError);
  }

  private isQuotaExhausted(error: unknown): boolean {
    if (!(error instanceof ProviderRequestError)) return false;
    return error.status === 429 || error.kind === "rate_limit" || error.kind === "quota_exceeded" || /quota|resource_exhausted/i.test(error.message);
  }

  private isTransient(error: unknown): boolean {
    if (!(error instanceof ProviderRequestError)) return false;
    return error.kind === "rate_limit" || error.kind === "transient" || error.status === 408 || error.status === 409 || error.status === 425 || error.status === 429 || (error.status !== undefined && error.status >= 500);
  }

  private isRateLimitOrHighDemand(error: unknown): boolean {
    return error instanceof ProviderRequestError && (error.status === 503 || error.status === 429);
  }

  private formatFinalError(error: unknown): Error {
    if (error instanceof ProviderRequestError && error.status === 503) {
      return new ProviderRequestError(
        `${error.message} Model is temporarily unavailable due to high demand. Please try again shortly.`,
        error.status,
        error.retryAfterMs,
        error.kind
      );
    }
    return error instanceof Error ? error : new Error("No configured provider could complete the request.");
  }
}

function defaultAbortableSleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError(signal));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError(signal));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function createAbortError(signal?: AbortSignal): Error {
  if (signal?.reason instanceof Error) return signal.reason;
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

