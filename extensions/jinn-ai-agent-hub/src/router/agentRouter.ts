import * as vscode from "vscode";
import { ProviderRegistry } from "../providers/providerRegistry";
import { AIProvider, AgentRequest, AgentResponse, ProviderRequestError, QuotaHandoffSignal } from "../providers/providerTypes";
import { RoutingMode } from "./routingMode";

export function shouldSwitchOnQuota(
  remainingRatio: number,
  options?: { localOnly?: boolean; candidateProvider?: string; threshold?: number }
): boolean {
  const threshold = options?.threshold ?? 0.10;
  const ratio = remainingRatio > 1 ? remainingRatio / 100 : remainingRatio;
  if (ratio > threshold) return false;
  if (options?.localOnly && options.candidateProvider) {
    const isLocal = /ollama|local/i.test(options.candidateProvider);
    if (!isLocal) return false;
  }
  return true;
}


export interface QuotaHandoffConfig {
  autoSwitchOnQuotaLow?: boolean;
  quotaHandoffThresholdPercent?: number;
  localOnly?: boolean;
  fallbackOrder?: string[];
}

export interface DegradedModelState {
  consecutiveFailures: number;
  backoffTurns: number;
  cooldownTurnsLeft: number;
}

export class AgentRouter {
  private readonly degradedModels = new Map<string, DegradedModelState>();
  private readonly quotaDepletedProviders = new Set<string>();

  constructor(
    private readonly registry: ProviderRegistry,
    private readonly retryAttempts = 2,
    private readonly sleep: (milliseconds: number, signal?: AbortSignal) => Promise<void> = defaultAbortableSleep,
    private readonly quotaConfig?: QuotaHandoffConfig
  ) {}

  isDegraded(providerId: string, model: string): boolean {
    const state = this.degradedModels.get(`${providerId}:${model}`);
    return Boolean(state && state.cooldownTurnsLeft > 0);
  }

  getDegradedState(providerId: string, model: string): DegradedModelState | undefined {
    return this.degradedModels.get(`${providerId}:${model}`);
  }

  markDegraded(providerId: string, model: string): DegradedModelState {
    const key = `${providerId}:${model}`;
    const prev = this.degradedModels.get(key);
    const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1;
    const backoffTurns = prev ? Math.min(8, prev.backoffTurns * 2) : 1;
    const next: DegradedModelState = { consecutiveFailures, backoffTurns, cooldownTurnsLeft: backoffTurns };
    this.degradedModels.set(key, next);
    return next;
  }

  clearDegraded(providerId: string, model: string): void {
    this.degradedModels.delete(`${providerId}:${model}`);
  }

  tickCooldown(providerId: string, model: string): void {
    const key = `${providerId}:${model}`;
    const state = this.degradedModels.get(key);
    if (state && state.cooldownTurnsLeft > 0) {
      state.cooldownTurnsLeft -= 1;
    }
  }

  isQuotaDepleted(providerId: string): boolean {
    return this.quotaDepletedProviders.has(providerId);
  }

  private getQuotaConfig(): { autoSwitch: boolean; thresholdPercent: number; localOnly: boolean; fallbackOrder?: string[] } {
    if (this.quotaConfig) {
      return {
        autoSwitch: this.quotaConfig.autoSwitchOnQuotaLow ?? true,
        thresholdPercent: Math.max(0, Math.min(90, this.quotaConfig.quotaHandoffThresholdPercent ?? 10)),
        localOnly: this.quotaConfig.localOnly ?? false,
        fallbackOrder: this.quotaConfig.fallbackOrder
      };
    }
    try {
      const cfg = vscode.workspace?.getConfiguration?.("jinnAgentHub");
      return {
        autoSwitch: cfg?.get<boolean>("autoSwitchOnQuotaLow") ?? true,
        thresholdPercent: Math.max(0, Math.min(90, cfg?.get<number>("quotaHandoffThresholdPercent") ?? 10)),
        localOnly: cfg?.get<boolean>("localOnly") ?? false,
        fallbackOrder: cfg?.get<string[]>("fallbackOrder")
      };
    } catch {
      return { autoSwitch: true, thresholdPercent: 10, localOnly: false };
    }
  }

  private async findNextEligibleProvider(
    currentId: string,
    candidateIds: string[],
    quotaDepleted: Set<string>,
    localOnly: boolean
  ): Promise<string | undefined> {
    for (const id of candidateIds) {
      if (id === currentId) continue;
      if (quotaDepleted.has(id)) continue;
      if (localOnly && !/ollama|local/i.test(id)) continue;
      const provider = this.registry.get(id);
      if (!provider) continue;
      const health = await provider.checkHealth();
      if (health.available) return id;
    }
    return undefined;
  }

  async complete(
    providerId: string,
    request: AgentRequest,
    signal?: AbortSignal,
    fallbackProviderIds: string[] = [],
    onChunk?: (text: string) => void,
    routingMode: RoutingMode = "automatic"
  ): Promise<AgentResponse> {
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
    const { autoSwitch, thresholdPercent, localOnly, fallbackOrder } = this.getQuotaConfig();

    if (localOnly && !/ollama|local/i.test(providerId)) {
      throw new Error(`Local-only mode is active, but provider ${providerId} is not local. Aborted without calling external API.`);
    }

    const effectiveFallbacks = routingMode === "manual"
      ? []
      : (fallbackOrder && fallbackOrder.length > 0 ? fallbackOrder : fallbackProviderIds);
    const mergedFallbacks = routingMode === "manual"
      ? [providerId]
      : [...new Set([providerId, ...effectiveFallbacks].filter(Boolean))];
    const quotaDepletedProviders = new Set<string>();
    let lastError: unknown;
    let exhaustedFrom: QuotaHandoffSignal | undefined;

    for (const candidateId of mergedFallbacks) {
      if (quotaDepletedProviders.has(candidateId)) continue;
      if (localOnly && !/ollama|local/i.test(candidateId)) {
        quotaDepletedProviders.add(candidateId);
        continue;
      }

      const provider: AIProvider | undefined = this.registry.get(candidateId);
      if (!provider) continue;

      if (signal?.aborted) throw createAbortError(signal);
      const health = await provider.checkHealth();
      if (signal?.aborted) throw createAbortError(signal);
      if (!health.available) {
        lastError = new Error(health.reason ?? `Provider unavailable: ${candidateId}`);
        continue;
      }

      for (let attempt = 0; attempt <= this.retryAttempts; attempt += 1) {
        if (signal?.aborted) throw createAbortError(signal);
        const timeoutMs = this.getRequestTimeoutMs();
        const timeoutController = new AbortController();
        let timedOut = false;
        const timeoutTimer = setTimeout(() => {
          timedOut = true;
          timeoutController.abort(new ProviderRequestError(`Request to ${candidateId} timed out after ${Math.round(timeoutMs / 1000)}s.`, 408, undefined, "transient"));
        }, timeoutMs);
        const onOuterAbort = () => timeoutController.abort(signal?.reason);
        signal?.addEventListener("abort", onOuterAbort, { once: true });
        try {
          const response =
            onChunk && typeof provider.stream === "function"
              ? await provider.stream(enhancedRequest, onChunk, timeoutController.signal)
              : await provider.complete(enhancedRequest, timeoutController.signal);
          if (onChunk && typeof provider.stream !== "function" && response.content) {
            onChunk(response.content);
          }
          if (exhaustedFrom && !response.quotaHandoff) {
            response.quotaHandoff = { ...exhaustedFrom, toProviderId: candidateId };
          } else if (
            autoSwitch &&
            response.remainingQuotaPercent !== undefined &&
            shouldSwitchOnQuota(response.remainingQuotaPercent, { localOnly, candidateProvider: candidateId, threshold: thresholdPercent / 100 })
          ) {
            const nextId = await this.findNextEligibleProvider(candidateId, mergedFallbacks, quotaDepletedProviders, localOnly);
            if (nextId) {
              quotaDepletedProviders.add(candidateId);
              response.quotaHandoff = {
                fromProviderId: candidateId,
                toProviderId: nextId,
                remainingPercent: response.remainingQuotaPercent,
                reason: `quota_switch: ${candidateId} -> ${nextId}, remaining <= ${thresholdPercent}%`
              };
            }
          }
          return response;
        } catch (error) {
          lastError = timedOut
            ? new ProviderRequestError(`Tempo limite excedido ao aguardar ${candidateId}. Tente novamente.`, 408, undefined, "transient")
            : error;
          if (signal?.aborted) throw error;
          if (error instanceof ProviderRequestError && (error.status === 400 || error.status === 401 || error.status === 402 || error.status === 403 || error.status === 404)) {
            if ((error.status === 401 || error.status === 403) && !localOnly) {
              const nextId = await this.findNextEligibleProvider(candidateId, mergedFallbacks, quotaDepletedProviders, localOnly);
              exhaustedFrom = {
                fromProviderId: candidateId,
                toProviderId: nextId,
                remainingPercent: 0,
                reason: `invalid_api_key: ${candidateId} returned HTTP ${error.status} (chave inválida ou sem permissão)`
              };
            }
            break;
          }
          if (!this.isTransient(error) || attempt === this.retryAttempts) {
            if (autoSwitch && this.isQuotaExhausted(error)) {
              quotaDepletedProviders.add(candidateId);
              const nextId = await this.findNextEligibleProvider(candidateId, mergedFallbacks, quotaDepletedProviders, localOnly);
              if (localOnly && !nextId) {
                throw new Error(`Local-only mode active: provider ${candidateId} exhausted quota and no local alternative exists. Aborted without external egress.`);
              }
              exhaustedFrom = {
                fromProviderId: candidateId,
                toProviderId: nextId,
                remainingPercent: 0,
                reason: `quota_switch: ${candidateId} -> ${nextId ?? "none"}, remaining <= ${thresholdPercent}% (Quota exhausted)`
              };
            }
            break;
          }
          const retryAfter = error instanceof ProviderRequestError ? error.retryAfterMs : undefined;
          const backoffMs = this.isRateLimitOrHighDemand(error)
            ? 1500 * 2 ** attempt
            : Math.min(1000 * 2 ** attempt, 8000);
          await this.sleep(retryAfter ?? backoffMs, signal);
        } finally {
          clearTimeout(timeoutTimer);
          signal?.removeEventListener("abort", onOuterAbort);
        }
      }
    }

    throw this.formatFinalError(lastError);
  }

  private isQuotaExhausted(error: unknown): boolean {
    if (!(error instanceof ProviderRequestError)) return false;
    return error.status === 429 || error.kind === "rate_limit" || error.kind === "quota_exceeded" || /quota|resource_exhausted/i.test(error.message);
  }

  private getRequestTimeoutMs(): number {
    try {
      const cfg = vscode.workspace?.getConfiguration?.("jinnAgentHub");
      const raw = cfg?.get<number>("requestTimeoutMs") ?? 60000;
      return Math.max(5000, Math.min(300000, raw));
    } catch {
      return 60000;
    }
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

