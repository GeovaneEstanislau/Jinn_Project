import {
  ILocalInference,
  LocalInferenceError,
  LocalInferenceRequest,
  LocalInferenceResponse,
  LocalInferenceStatus,
  LocalMemoryPolicy
} from "./localInference";
import { estimateTextTokens } from "../orchestrator/contextEngine";

export type OllamaAdapterErrorCode =
  | "NON_LOOPBACK_REJECTED"
  | "SERVICE_STOPPED"
  | "MODEL_MISSING"
  | "CLOUD_MODEL_REJECTED"
  | "CONTEXT_OVERFLOW"
  | "TIMEOUT"
  | "CANCELLED"
  | "HTTP_ERROR"
  | "INVALID_RESPONSE";

export class OllamaLocalError extends Error {
  constructor(
    public readonly code: OllamaAdapterErrorCode,
    message: string
  ) {
    super(message);
    this.name = "OllamaLocalError";
  }
}

export interface OllamaLocalConfig {
  model: string;
  baseUrl?: string;
  numCtx?: number;
  defaultTimeoutMs?: number;
  coldLoadTimeoutMs?: number;
  memoryPolicy?: LocalMemoryPolicy;
}

export interface OllamaInferenceResponse extends LocalInferenceResponse {
  truncated: boolean;
  doneReason?: string;
}

const ALLOWED_OLLAMA_BASE_URL = "http://127.0.0.1:11434";

function isCloudModelName(model: string): boolean {
  const lower = model.trim().toLowerCase();
  return lower.endsWith(":cloud") || lower.endsWith("-cloud") || lower.includes(":cloud-") || lower.startsWith("cloud/");
}

export class OllamaLocalAdapter implements ILocalInference {
  private readonly baseUrl: string;
  private readonly numCtx: number;
  private readonly defaultTimeoutMs: number;
  private readonly coldLoadTimeoutMs: number;
  private readonly memoryPolicy: LocalMemoryPolicy;
  private loadedOnce = false;

  constructor(
    private readonly config: OllamaLocalConfig,
    private readonly fetchFn: typeof fetch = fetch
  ) {
    this.baseUrl = (config.baseUrl ?? ALLOWED_OLLAMA_BASE_URL).replace(/\/+$/, "");
    if (this.baseUrl !== ALLOWED_OLLAMA_BASE_URL) {
      throw new OllamaLocalError(
        "NON_LOOPBACK_REJECTED",
        `Refusing non-loopback Ollama baseUrl "${this.baseUrl}". Only ${ALLOWED_OLLAMA_BASE_URL} is allowed.`
      );
    }
    if (isCloudModelName(config.model)) {
      throw new OllamaLocalError(
        "CLOUD_MODEL_REJECTED",
        `Cloud model "${config.model}" is rejected. Only local Ollama models are allowed.`
      );
    }
    this.numCtx = config.numCtx ?? 4096;
    this.defaultTimeoutMs = config.defaultTimeoutMs ?? 30_000;
    this.coldLoadTimeoutMs = config.coldLoadTimeoutMs ?? 120_000;
    this.memoryPolicy = config.memoryPolicy ?? "ADAPTIVE";
  }

  async checkAvailability(): Promise<LocalInferenceStatus> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}/api/tags`, {
        method: "GET",
        redirect: "error"
      });
      if (!res.ok) {
        return {
          available: false,
          running: false,
          host: "127.0.0.1",
          port: 11434,
          memoryPolicy: this.memoryPolicy,
          reason: `SERVICE_STOPPED: HTTP ${res.status}`
        };
      }
      const data: any = await res.json();
      const models: Array<{ name?: string; model?: string }> = Array.isArray(data?.models) ? data.models : [];
      const found = models.some(m => m.name === this.config.model || m.model === this.config.model);
      if (!found) {
        return {
          available: false,
          running: true,
          host: "127.0.0.1",
          port: 11434,
          memoryPolicy: this.memoryPolicy,
          reason: `MODEL_MISSING: ${this.config.model}`
        };
      }
      return {
        available: true,
        running: true,
        host: "127.0.0.1",
        port: 11434,
        memoryPolicy: this.memoryPolicy
      };
    } catch (error: any) {
      return {
        available: false,
        running: false,
        host: "127.0.0.1",
        port: 11434,
        memoryPolicy: this.memoryPolicy,
        reason: `SERVICE_STOPPED: ${error?.message ?? "unreachable"}`
      };
    }
  }

  async start(): Promise<void> {
    const status = await this.checkAvailability();
    if (!status.available) {
      if (status.reason?.startsWith("MODEL_MISSING")) {
        throw new OllamaLocalError("MODEL_MISSING", status.reason);
      }
      throw new OllamaLocalError("SERVICE_STOPPED", status.reason ?? "Ollama service is not running.");
    }
  }

  async generate(
    request: LocalInferenceRequest & { format?: "json" }
  ): Promise<OllamaInferenceResponse> {
    if (request.signal?.aborted) {
      throw new OllamaLocalError("CANCELLED", "Request cancelled before start.");
    }

    const numPredict = request.maxTokens ?? 256;
    const estimatedPromptTokens = Math.ceil(estimateTextTokens(request.prompt) * 1.15);
    if (estimatedPromptTokens + numPredict > this.numCtx) {
      throw new OllamaLocalError(
        "CONTEXT_OVERFLOW",
        `Estimated prompt (${estimatedPromptTokens}) + num_predict (${numPredict}) exceeds num_ctx (${this.numCtx}).`
      );
    }

    const startedAt = Date.now();
    const timeoutMs = request.timeoutMs ?? (this.loadedOnce ? this.defaultTimeoutMs : this.coldLoadTimeoutMs);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onExternalAbort = () => controller.abort();
    request.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const body: Record<string, unknown> = {
        model: this.config.model,
        prompt: request.prompt,
        stream: false,
        options: {
          num_ctx: this.numCtx,
          num_predict: numPredict,
          temperature: request.temperature ?? 0.1
        }
      };
      if (request.format) {
        body.format = request.format;
      }

      const res = await this.fetchFn(`${this.baseUrl}/api/generate`, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });

      if (!res.ok) {
        throw new OllamaLocalError("HTTP_ERROR", `Ollama returned HTTP ${res.status}`);
      }

      const data: any = await res.json();
      if (!data || typeof data.response !== "string") {
        throw new OllamaLocalError("INVALID_RESPONSE", "Ollama response missing string 'response'.");
      }

      this.loadedOnce = true;
      const doneReason = typeof data.done_reason === "string" ? data.done_reason : undefined;
      return {
        text: data.response,
        tokensGenerated: typeof data.eval_count === "number" ? data.eval_count : undefined,
        latencyMs: Date.now() - startedAt,
        modelPath: this.config.model,
        truncated: doneReason === "length",
        doneReason
      };
    } catch (error: any) {
      if (error instanceof OllamaLocalError || error instanceof LocalInferenceError) throw error;
      if (timedOut) {
        throw new OllamaLocalError("TIMEOUT", `Ollama request exceeded ${timeoutMs}ms timeout.`);
      }
      if (request.signal?.aborted || error?.name === "AbortError") {
        throw new OllamaLocalError("CANCELLED", "Ollama request was cancelled.");
      }
      throw new OllamaLocalError("HTTP_ERROR", error?.message ?? "Ollama request failed.");
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  async stop(): Promise<void> {
    // Deliberately does NOT stop the user's external Ollama service.
  }
}
