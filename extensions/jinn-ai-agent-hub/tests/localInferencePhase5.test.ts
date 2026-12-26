import { EventEmitter } from "events";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LlamaCppAdapter, LocalInferenceError } from "../src/inference/localInference";

class FakeChildProcess extends EventEmitter {
  exitCode: number | null = null;
  killed = false;
  kill = vi.fn(() => {
    this.killed = true;
    this.exitCode = 0;
    this.emit("exit", 0);
    return true;
  });
}

describe("JINN-SUPERVISOR-INFERENCE-005 — LlamaCppAdapter (simulated runtime)", () => {
  let tmpDir: string;
  let binPath: string;
  let modelPath: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "jinn-inf-005-"));
    binPath = path.join(tmpDir, "llama-server.exe");
    modelPath = path.join(tmpDir, "smollm2-360m-q4.gguf");
    await fs.writeFile(binPath, "fake-bin", "utf8");
    await fs.writeFile(modelPath, "fake-model", "utf8");
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("rejects non-loopback hosts including localhost and ::1", () => {
    expect(() => new LlamaCppAdapter({ binaryPath: binPath, modelPath, host: "0.0.0.0" })).toThrow(LocalInferenceError);
    expect(() => new LlamaCppAdapter({ binaryPath: binPath, modelPath, host: "localhost" })).toThrow(LocalInferenceError);
    expect(() => new LlamaCppAdapter({ binaryPath: binPath, modelPath, host: "::1" })).toThrow(LocalInferenceError);
  });

  it("reports missing binary explicitly", async () => {
    const adapter = new LlamaCppAdapter({ binaryPath: path.join(tmpDir, "missing.exe"), modelPath });
    const status = await adapter.checkAvailability();
    expect(status.available).toBe(false);
    expect(status.reason).toContain("BINARY_MISSING");
  });

  it("refuses start when port is already occupied", async () => {
    const fakeFetch = vi.fn(async (url: string) => {
      if (url.endsWith("/health")) return { ok: true, status: 200 };
      throw new Error("unexpected");
    }) as any;
    const fakeSpawn = vi.fn(() => new FakeChildProcess()) as any;
    const adapter = new LlamaCppAdapter({ binaryPath: binPath, modelPath }, fakeFetch, fakeSpawn);

    await expect(adapter.start()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(fakeSpawn).not.toHaveBeenCalled();
  });

  it("shares a single start promise for concurrent calls, waits for /health 200, generates, and stops cleanly", async () => {
    const fakeProc = new FakeChildProcess();
    let healthChecks = 0;
    let portProbeDone = false;
    const fakeFetch = vi.fn(async (url: string) => {
      if (url.endsWith("/health")) {
        if (!portProbeDone) {
          portProbeDone = true;
          throw new Error("ECONNREFUSED");
        }
        healthChecks += 1;
        return { ok: healthChecks >= 2, status: healthChecks >= 2 ? 200 : 503 };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ content: '{"decision":"ALLOW"}', tokens_predicted: 6 })
      };
    }) as any;
    const fakeSpawn = vi.fn(() => fakeProc) as any;

    const adapter = new LlamaCppAdapter(
      { binaryPath: binPath, modelPath, healthPollIntervalMs: 5, startupTimeoutMs: 500 },
      fakeFetch,
      fakeSpawn
    );
    await Promise.all([adapter.start(), adapter.start()]);
    expect(fakeSpawn).toHaveBeenCalledTimes(1);
    expect(healthChecks).toBeGreaterThanOrEqual(2);

    const res = await adapter.generate({ prompt: "Check compliance" });
    expect(res.text).toBe('{"decision":"ALLOW"}');
    expect(res.tokensGenerated).toBe(6);

    await adapter.stop();
    expect(fakeProc.kill).toHaveBeenCalledTimes(1);
  });

  it("kills process and throws TIMEOUT if /health never returns 200", async () => {
    const fakeProc = new FakeChildProcess();
    const fakeFetch = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as any;
    const adapter = new LlamaCppAdapter(
      { binaryPath: binPath, modelPath, healthPollIntervalMs: 5, startupTimeoutMs: 30 },
      fakeFetch,
      vi.fn(() => fakeProc) as any
    );

    await expect(adapter.start()).rejects.toMatchObject({ code: "TIMEOUT" });
    expect(fakeProc.kill).toHaveBeenCalledTimes(1);
  });

  it("handles cancellation and timeout during generate()", async () => {
    const fakeProc = new FakeChildProcess();
    let healthPhase = false;
    const fakeFetch = vi.fn((url: string, init: RequestInit) => {
      if (url.endsWith("/health")) {
        if (!healthPhase) {
          healthPhase = true;
          return Promise.reject(new Error("ECONNREFUSED"));
        }
        return Promise.resolve({ ok: true, status: 200 });
      }
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }) as any;
    const adapter = new LlamaCppAdapter(
      { binaryPath: binPath, modelPath, healthPollIntervalMs: 5, startupTimeoutMs: 500 },
      fakeFetch,
      vi.fn(() => fakeProc) as any
    );
    await adapter.start();

    await expect(adapter.generate({ prompt: "slow", timeoutMs: 25 })).rejects.toMatchObject({ code: "TIMEOUT" });
    const ac = new AbortController();
    ac.abort();
    await expect(adapter.generate({ prompt: "cancelled", signal: ac.signal })).rejects.toMatchObject({ code: "CANCELLED" });
    await adapter.stop();
  });

  it("does not treat an occupied port at /health 503 as available", async () => {
    const fakeFetch = vi.fn(async (url: string) => {
      if (url.endsWith("/health")) return { ok: false, status: 503 };
      throw new Error("unexpected");
    }) as any;
    const fakeSpawn = vi.fn(() => new FakeChildProcess()) as any;
    const adapter = new LlamaCppAdapter(
      { binaryPath: binPath, modelPath },
      fakeFetch,
      fakeSpawn
    );

    await expect(adapter.start()).rejects.toMatchObject({ code: "PORT_IN_USE" });
    expect(fakeSpawn).not.toHaveBeenCalled();
  });

  it("stop() waits for process exit instead of returning immediately", async () => {
    const delayedProc = new FakeChildProcess();
    delayedProc.kill = vi.fn(() => {
      delayedProc.killed = true;
      setTimeout(() => {
        delayedProc.exitCode = 0;
        delayedProc.emit("exit", 0);
      }, 20);
      return true;
    });

    let healthPhase = false;
    const fakeFetch = vi.fn(async (url: string) => {
      if (url.endsWith("/health")) {
        if (!healthPhase) {
          healthPhase = true;
          throw new Error("ECONNREFUSED");
        }
        return { ok: true, status: 200 };
      }
      throw new Error("unexpected");
    }) as any;
    const adapter = new LlamaCppAdapter(
      { binaryPath: binPath, modelPath, healthPollIntervalMs: 5, startupTimeoutMs: 500 },
      fakeFetch,
      vi.fn(() => delayedProc) as any
    );

    await adapter.start();
    const startedAt = Date.now();
    await adapter.stop();
    expect(delayedProc.exitCode).toBe(0);
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(15);
  });
});
