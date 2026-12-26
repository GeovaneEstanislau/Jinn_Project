import { spawn, ChildProcess } from "child_process";
import * as fs from "fs/promises";

export type LocalInferenceErrorCode =
  | "BINARY_MISSING"
  | "MODEL_MISSING"
  | "NON_LOOPBACK_REJECTED"
  | "PORT_IN_USE"
  | "STARTUP_FAILED"
  | "NOT_RUNNING"
  | "TIMEOUT"
  | "CANCELLED"
  | "HTTP_ERROR"
  | "INVALID_RESPONSE";

export class LocalInferenceError extends Error {
  constructor(
    public readonly code: LocalInferenceErrorCode,
    message: string
  ) {
    super(message);
    this.name = "LocalInferenceError";
  }
}

export type LocalMemoryPolicy = "PINNED" | "ADAPTIVE" | "ON_DEMAND";

export interface LocalInferenceRequest {
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface LocalInferenceResponse {
  text: string;
  tokensGenerated?: number;
  latencyMs: number;
  modelPath: string;
}

export interface LocalInferenceStatus {
  available: boolean;
  running: boolean;
  host: string;
  port: number;
  memoryPolicy: LocalMemoryPolicy;
  reason?: string;
}

export interface ILocalInference {
  checkAvailability(): Promise<LocalInferenceStatus>;
  start(): Promise<void>;
  generate(request: LocalInferenceRequest): Promise<LocalInferenceResponse>;
  stop(): Promise<void>;
}

export interface LlamaCppConfig {
  binaryPath: string;
  modelPath: string;
  host?: string;
  port?: number;
  contextSize?: number;
  memoryPolicy?: LocalMemoryPolicy;
  startupTimeoutMs?: number;
  healthPollIntervalMs?: number;
  stopTimeoutMs?: number;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1"]);

export class LlamaCppAdapter implements ILocalInference {
  private readonly host: string;
  private readonly port: number;
  private readonly contextSize: number;
  private readonly memoryPolicy: LocalMemoryPolicy;
  private readonly startupTimeoutMs: number;
  private readonly healthPollIntervalMs: number;
  private readonly stopTimeoutMs: number;
  private proc?: ChildProcess;
  private startingPromise?: Promise<void>;
  private stopping = false;

  constructor(
    private readonly config: LlamaCppConfig,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly spawnFn: typeof spawn = spawn
  ) {
    this.host = config.host ?? "127.0.0.1";
    this.port = config.port ?? 8089;
    this.contextSize = config.contextSize ?? 2048;
    this.memoryPolicy = config.memoryPolicy ?? "ADAPTIVE";
    this.startupTimeoutMs = config.startupTimeoutMs ?? 30_000;
    this.healthPollIntervalMs = config.healthPollIntervalMs ?? 50;
    this.stopTimeoutMs = config.stopTimeoutMs ?? 3_000;

    if (!LOOPBACK_HOSTS.has(this.host)) {
      throw new LocalInferenceError(
        "NON_LOOPBACK_REJECTED",
        `Refusing non-loopback host "${this.host}". Local inference must bind strictly to 127.0.0.1.`
      );
    }
  }

  private get baseUrl(): string {
    return `http://${this.host}:${this.port}`;
  }

  async checkAvailability(): Promise<LocalInferenceStatus> {
    try {
      await fs.access(this.config.binaryPath);
    } catch {
      return {
        available: false,
        running: false,
        host: this.host,
        port: this.port,
        memoryPolicy: this.memoryPolicy,
        reason: `BINARY_MISSING: ${this.config.binaryPath}`
      };
    }

    try {
      await fs.access(this.config.modelPath);
    } catch {
      return {
        available: false,
        running: false,
        host: this.host,
        port: this.port,
        memoryPolicy: this.memoryPolicy,
        reason: `MODEL_MISSING: ${this.config.modelPath}`
      };
    }

    const running = this.proc !== undefined && this.proc.exitCode === null && !this.proc.killed;
    return {
      available: true,
      running,
      host: this.host,
      port: this.port,
      memoryPolicy: this.memoryPolicy
    };
  }

  private async isPortResponding(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 250);
    try {
      const res = await this.fetchFn(`${this.baseUrl}/health`, {
        method: "GET",
        redirect: "error",
        signal: controller.signal
      });
      return res !== undefined;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  private async waitForHealth(spawned: ChildProcess, earlyErrorRef: { error?: Error }): Promise<void> {
    const deadline = Date.now() + this.startupTimeoutMs;
    while (Date.now() < deadline) {
      if (this.stopping) {
        throw new LocalInferenceError("CANCELLED", "llama-server startup cancelled by stop().");
      }
      if (earlyErrorRef.error) {
        throw new LocalInferenceError("STARTUP_FAILED", earlyErrorRef.error.message);
      }
      if (spawned.exitCode !== null || spawned.killed) {
        throw new LocalInferenceError("STARTUP_FAILED", `llama-server exited prematurely with code ${String(spawned.exitCode)}.`);
      }
      try {
        const res = await this.fetchFn(`${this.baseUrl}/health`, { method: "GET", redirect: "error" });
        if (res.ok) return;
      } catch {
        // Server still loading; retry until deadline.
      }
      await new Promise(resolve => setTimeout(resolve, this.healthPollIntervalMs));
    }
    throw new LocalInferenceError("TIMEOUT", `llama-server did not become healthy within ${this.startupTimeoutMs}ms.`);
  }

  async start(): Promise<void> {
    if (this.startingPromise) {
      return this.startingPromise;
    }
    if (this.proc && this.proc.exitCode === null && !this.proc.killed) {
      return;
    }

    this.stopping = false;
    const promise = (async () => {
      const status = await this.checkAvailability();
      if (!status.available) {
        if (status.reason?.startsWith("BINARY_MISSING")) {
          throw new LocalInferenceError("BINARY_MISSING", status.reason);
        }
        throw new LocalInferenceError("MODEL_MISSING", status.reason ?? "Model unavailable");
      }

      if (await this.isPortResponding()) {
        throw new LocalInferenceError("PORT_IN_USE", `Port ${this.host}:${this.port} is already in use.`);
      }

      const args = [
        "-m", this.config.modelPath,
        "--host", this.host,
        "--port", String(this.port),
        "-c", String(this.contextSize)
      ];
      const spawned = this.spawnFn(this.config.binaryPath, args, { stdio: "ignore" });
      this.proc = spawned;
      const earlyErrorRef: { error?: Error } = {};

      spawned.once("error", err => {
        earlyErrorRef.error = err;
        if (this.proc === spawned) {
          this.proc = undefined;
        }
      });
      spawned.once("exit", () => {
        if (this.proc === spawned) {
          this.proc = undefined;
        }
      });

      try {
        await this.waitForHealth(spawned, earlyErrorRef);
      } catch (error) {
        await this.terminateProcess(spawned);
        if (this.proc === spawned) {
          this.proc = undefined;
        }
        throw error;
      }
    })();

    this.startingPromise = promise;
    try {
      await promise;
    } finally {
      if (this.startingPromise === promise) {
        this.startingPromise = undefined;
      }
    }
  }

  async generate(request: LocalInferenceRequest): Promise<LocalInferenceResponse> {
    if (!this.proc || this.proc.exitCode !== null || this.proc.killed) {
      throw new LocalInferenceError("NOT_RUNNING", "llama-server process is not running.");
    }
    if (request.signal?.aborted) {
      throw new LocalInferenceError("CANCELLED", "Local inference request was cancelled before start.");
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    const timeoutMs = request.timeoutMs ?? 30_000;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => controller.abort();
    request.signal?.addEventListener("abort", onExternalAbort, { once: true });

    try {
      const res = await this.fetchFn(`${this.baseUrl}/completion`, {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: request.prompt,
          n_predict: request.maxTokens ?? 256,
          temperature: request.temperature ?? 0.1
        }),
        signal: controller.signal
      });

      if (!res.ok) {
        throw new LocalInferenceError("HTTP_ERROR", `llama-server returned HTTP ${res.status}`);
      }

      const data: any = await res.json();
      if (!data || typeof data.content !== "string") {
        throw new LocalInferenceError("INVALID_RESPONSE", "llama-server response missing string 'content'.");
      }

      return {
        text: data.content,
        tokensGenerated: typeof data.tokens_predicted === "number" ? data.tokens_predicted : undefined,
        latencyMs: Date.now() - startedAt,
        modelPath: this.config.modelPath
      };
    } catch (error: any) {
      if (error instanceof LocalInferenceError) throw error;
      if (timedOut) {
        throw new LocalInferenceError("TIMEOUT", `Local inference exceeded ${timeoutMs}ms timeout.`);
      }
      if (request.signal?.aborted || error?.name === "AbortError") {
        throw new LocalInferenceError("CANCELLED", "Local inference request was cancelled.");
      }
      throw new LocalInferenceError("HTTP_ERROR", error?.message ?? "Local inference request failed.");
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onExternalAbort);
    }
  }

  private async terminateProcess(p: ChildProcess): Promise<void> {
    if (p.exitCode !== null || p.killed) return;
    await new Promise<void>(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(forceTimer);
        resolve();
      };
      p.once("exit", done);
      const forceTimer = setTimeout(() => {
        if (p.exitCode === null) {
          try { p.kill("SIGKILL"); } catch { /* ignore */ }
        }
        done();
      }, this.stopTimeoutMs);
      try {
        p.kill();
      } catch {
        done();
      }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const p = this.proc;
    if (p) {
      await this.terminateProcess(p);
      if (this.proc === p) {
        this.proc = undefined;
      }
    }
    if (this.startingPromise) {
      await this.startingPromise.catch(() => undefined);
    }
  }
}
